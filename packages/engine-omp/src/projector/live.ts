import type { AgentEvent } from '@poietica/runtime/model'
import {
  type AgentRef,
  type CompactionMarkerPayload,
  compactionActionSchema,
  compactionReasonSchema,
  type FrameId,
  frameId,
  type OmpToolInputOf,
  type OmpToolOutputOf,
  RETRY_NOTICE_SOURCE,
  type RetryNotice,
  type StepId,
  stepId,
  type TranscriptAttachment,
  type TurnId,
  turnId,
} from '@poietica/runtime/model'
import { agentRefsOf } from './agent-refs'
import {
  agentUpdated,
  attachmentAdded,
  compacted,
  itemCompleted,
  itemDelta,
  itemStarted,
  itemsRemoved,
  markerRaised,
  noticeRaised,
  runCompleted,
  runStarted,
  stepCompleted,
  stepStarted,
} from './events'
import { assistantFrameId, interjectionFrameId } from './frame-ids'
import { GOAL_CONTINUATION_ORIGIN, type TurnOrigin, userOrigin } from './origin'
import { retryEndState, retryErrorText, retryMessageOf } from './retry'

export interface ImageAttachmentInput {
  readonly attachmentId: string
  readonly mediaType: string
  readonly sha256: string
  readonly name?: string
}

function attachmentOf(input: ImageAttachmentInput): TranscriptAttachment {
  return {
    attachmentId: input.attachmentId,
    mediaType: input.mediaType,
    source: { kind: 'blob', sha256: input.sha256 },
    ...(input.name === undefined ? {} : { name: input.name }),
  }
}

export interface FileAttachmentInput {
  readonly attachmentId: string
  readonly name: string
}

export const FILE_MEDIA_TYPE = 'application/octet-stream'

export function fileAttachmentOf(input: FileAttachmentInput): TranscriptAttachment {
  return { attachmentId: input.attachmentId, mediaType: FILE_MEDIA_TYPE, name: input.name }
}

function refsOf(toolName: string, output: unknown): { readonly agentRefs?: readonly AgentRef[] } {
  const agentRefs = agentRefsOf(toolName, output)
  return agentRefs === undefined ? {} : { agentRefs }
}

export const TOOL_FALLBACK_TEXT = '这一步的内容无法显示（详情已写入日志）'

interface Streaming {
  readonly id: string
  readonly kind: 'text' | 'thinking'
  readonly block: number
  readonly step: string
  readonly emitted: number
  readonly since: number
}

interface RetrySlot {
  readonly turnId: TurnId
  readonly stepId: StepId
  readonly frameId: FrameId
  readonly notice: RetryNotice
}

export const TOOL_INPUT_INTERVAL_MS = 250

export const TOOL_INPUT_MIN_GROWTH_BYTES = 16 * 1024

export const TOOL_INPUT_MAX_WAIT_MS = 1000

interface SerializedInput {
  readonly json: string
  readonly bytes: number
}

interface PendingInput {
  readonly frameId: string
  readonly turnId: TurnId
  readonly stepId: StepId
  readonly toolName: string
  readonly args: unknown
  readonly sent: string | null
  readonly sentBytes: number | null
  readonly sentAt: number
  readonly checkedAt: number
}

interface ToolInputEvent {
  readonly toolCallId: string
  readonly toolName: string
  readonly args: unknown
  readonly final: boolean
}

const utf8 = new TextEncoder()

function serializeInput(args: unknown): SerializedInput | null {
  try {
    const json = JSON.stringify(args)
    return json === undefined ? null : { json, bytes: utf8.encode(json).byteLength }
  } catch {
    return null
  }
}

export interface LiveProjectorOptions {
  readonly now: () => number
  readonly iso?: (ms: number) => string
}

export class LiveProjector {
  private turn = 0
  private step = 0
  private frame = 0
  private message = -1
  private block = -1
  private interjections = 0
  private turnOpen = false
  private stepOpen = false
  private stepStartedAt = ''
  private stepUsed = false
  private stepSealed = false
  private streamFrames = 0
  private streaming: Streaming | null = null
  private lastStream: Streaming | null = null
  private readonly openFrames = new Map<
    string,
    { readonly step: string; readonly kind: 'text' | 'thinking'; text: string; sealed: boolean }
  >()
  private readonly tools = new Map<string, string>()
  private readonly toolSteps = new Map<string, StepId>()
  private readonly args = new Map<string, unknown>()
  private readonly intents = new Map<string, string>()
  private readonly inputs = new Map<string, PendingInput>()
  private origin: TurnOrigin = { kind: 'user' }
  private prompt: string | undefined = undefined
  private promptId: string | undefined
  private startedAt = ''
  private attachmentIds: readonly string[] = []
  private turnAttachments: readonly TranscriptAttachment[] = []

  private compactionSeq = 0
  private compactionOpen: { readonly id: string; readonly at: string } | null = null

  private retrySlot: RetrySlot | null = null

  constructor(private readonly o: LiveProjectorOptions) {}

  private now(): string {
    const ms = this.o.now()
    return this.o.iso === undefined ? new Date(ms).toISOString() : this.o.iso(ms)
  }

  get turnOrdinal(): number {
    return this.turn
  }

  get isTurnOpen(): boolean {
    return this.turnOpen
  }

  get openTurnAttachments(): readonly TranscriptAttachment[] {
    return this.turnOpen ? this.turnAttachments : []
  }

  seat(ordinal: number): void {
    if (this.turnOpen) return
    this.turn = ordinal
  }

  attachmentOp(input: ImageAttachmentInput): AgentEvent[] {
    return [attachmentAdded(attachmentOf(input), this.now())]
  }

  userTurn(input: {
    readonly text: string
    readonly attachmentIds?: readonly string[]
    readonly images?: readonly ImageAttachmentInput[]
    readonly files?: readonly FileAttachmentInput[]
    readonly promptId?: string
    readonly skills?: readonly string[]
    readonly origin?: 'automation'
  }): AgentEvent[] {
    const pictures = (input.images ?? []).map(attachmentOf)
    const attachments = [...pictures, ...(input.files ?? []).map(fileAttachmentOf)]
    const attachmentIds =
      attachments.length > 0 ? attachments.map((attachment) => attachment.attachmentId) : (input.attachmentIds ?? [])
    const skills = input.skills ?? []
    const origin = input.origin === 'automation' ? ({ kind: 'cron' } as const) : userOrigin(skills)
    const { ordinal, turn, at } = this.openTurn({
      origin,
      prompt: input.text,
      promptId: input.promptId,
      attachmentIds,
    })
    this.turnAttachments = pictures
    return [
      ...attachments.map((attachment): AgentEvent => attachmentAdded(attachment, at)),
      runStarted(
        {
          kind: 'turn',
          turnId: turn,
          ordinal,
          state: 'running',
          origin,
          prompt: input.text,
          startedAt: at,
          ...(input.promptId === undefined ? {} : { triggerPromptId: input.promptId }),
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        },
        at,
      ),
      stepStarted(
        turn,
        { kind: 'step', stepId: stepId(turn, 0), turnId: turn, ordinal: 0, state: 'running', startedAt: at },
        at,
      ),
    ]
  }

  goalContinuationTurn(): AgentEvent[] {
    const { ordinal, turn, at } = this.openTurn({
      origin: GOAL_CONTINUATION_ORIGIN,
      prompt: undefined,
      promptId: undefined,
      attachmentIds: [],
    })
    return [
      runStarted(
        { kind: 'turn', turnId: turn, ordinal, state: 'running', origin: GOAL_CONTINUATION_ORIGIN, startedAt: at },
        at,
      ),
      stepStarted(
        turn,
        { kind: 'step', stepId: stepId(turn, 0), turnId: turn, ordinal: 0, state: 'running', startedAt: at },
        at,
      ),
    ]
  }

  private openTurn(input: {
    readonly origin: TurnOrigin
    readonly prompt: string | undefined
    readonly promptId: string | undefined
    readonly attachmentIds: readonly string[]
  }): { readonly ordinal: number; readonly turn: string; readonly at: string } {
    const ordinal = this.turn + 1
    const at = this.now()
    this.turn = ordinal
    this.step = 0
    this.frame = 0
    this.message = -1
    this.block = -1
    this.interjections = 0
    this.lastStream = null
    this.openFrames.clear()
    this.turnOpen = true
    this.stepOpen = true
    this.stepStartedAt = at
    this.stepUsed = false
    this.stepSealed = false
    this.streamFrames = 0
    this.streaming = null
    this.tools.clear()
    this.toolSteps.clear()
    this.args.clear()
    this.intents.clear()
    this.inputs.clear()
    this.origin = input.origin
    this.prompt = input.prompt
    this.promptId = input.promptId
    this.startedAt = at
    this.attachmentIds = input.attachmentIds
    this.turnAttachments = []
    return { ordinal, turn: turnId(ordinal), at }
  }

  steeredFrame(
    text: string,
    images: readonly ImageAttachmentInput[] = [],
    files: readonly FileAttachmentInput[] = [],
    skills: readonly string[] = [],
  ): AgentEvent[] {
    if (!this.turnOpen) return this.userTurn({ text, images, files, skills })
    const attachments = [...images.map(attachmentOf), ...files.map(fileAttachmentOf)]
    const attachmentIds = attachments.map((attachment) => attachment.attachmentId)
    const sealed = this.sealStream()
    this.streaming = null
    const turn = turnId(this.turn)
    const opened = [...sealed, ...(this.stepUsed ? this.advanceStep() : [])]
    const step = stepId(turn, this.step)
    this.stepUsed = true
    this.stepSealed = true
    this.interjections += 1
    const id = interjectionFrameId(turn, this.interjections)
    const at = this.now()
    const frame = {
      kind: 'text' as const,
      role: 'user' as const,
      frameId: id,
      text,
      origin: userOrigin(skills),
      ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
    }
    return [
      ...opened,
      ...attachments.map((attachment): AgentEvent => attachmentAdded(attachment, at)),
      itemStarted(turn, step, frame, at),
      itemCompleted(turn, step, frame, at),
    ]
  }

  assistantMessageStart(): AgentEvent[] {
    if (!this.turnOpen) return []
    const sealed = this.sealStream()
    this.message += 1
    this.block = -1
    this.streaming = null
    if (this.stepUsed) this.stepSealed = true
    this.streamFrames = 0
    return sealed
  }

  private advanceStep(): AgentEvent[] {
    const turn = turnId(this.turn)
    const at = this.now()
    const closed = this.closeStepOp('completed', at)
    this.step += 1
    this.stepStartedAt = at
    this.stepUsed = false
    this.stepSealed = false
    this.streamFrames = 0
    return [
      closed,
      stepStarted(
        turn,
        {
          kind: 'step',
          stepId: stepId(turn, this.step),
          turnId: turn,
          ordinal: this.step,
          state: 'running',
          startedAt: at,
        },
        at,
      ),
    ]
  }

  private closeStepOp(state: 'completed' | 'failed' | 'interrupted', at: string): AgentEvent {
    const turn = turnId(this.turn)
    return stepCompleted(
      turn,
      {
        kind: 'step',
        stepId: stepId(turn, this.step),
        turnId: turn,
        ordinal: this.step,
        state,
        ...(this.stepStartedAt === '' ? {} : { startedAt: this.stepStartedAt }),
        endedAt: at,
      },
      at,
    )
  }

  private placeStream(): AgentEvent[] {
    const opened = this.stepSealed ? this.advanceStep() : []
    this.stepUsed = true
    this.streamFrames += 1
    return opened
  }

  private placeTool(toolCallId: string): AgentEvent[] {
    const opened = this.stepSealed || this.streamFrames > 0 ? this.advanceStep() : []
    this.stepUsed = true
    this.streamFrames = 0
    this.toolSteps.set(toolCallId, stepId(turnId(this.turn), this.step))
    return opened
  }

  private toolStepOf(toolCallId: string): StepId {
    return this.toolSteps.get(toolCallId) ?? stepId(turnId(this.turn), this.step)
  }

  textDelta(delta: string, contentIndex?: number): AgentEvent[] {
    return this.stream('text', delta, contentIndex)
  }

  thinkingDelta(delta: string, contentIndex?: number): AgentEvent[] {
    return this.stream('thinking', delta, contentIndex)
  }

  private stream(kind: 'text' | 'thinking', delta: string, contentIndex: number | undefined): AgentEvent[] {
    if (!this.turnOpen) return []
    const turn = turnId(this.turn)
    const open = this.streaming
    if (open !== null && open.kind === kind && (contentIndex === undefined || open.block === contentIndex)) {
      return [
        appendOp(turn, open.step, open.id, open.kind, open.emitted, delta, this.now()),
        ...this.advance(open, delta),
      ]
    }
    const block = contentIndex ?? this.block + 1
    this.block = Math.max(this.block, block)
    const id = assistantFrameId(turn, Math.max(0, this.message), block)
    const last = this.lastStream
    if (last !== null && last.id === id && last.kind === kind) {
      const held = this.openFrames.get(id)
      if (held !== undefined) held.sealed = false
      const resumed: Streaming = { ...last, since: 0 }
      return [
        appendOp(turn, resumed.step, id, resumed.kind, resumed.emitted, delta, this.now()),
        ...this.advance(resumed, delta),
      ]
    }
    const opened = this.placeStream()
    const step = stepId(turn, this.step)
    const created: Streaming = { id, kind, block, step, emitted: 0, since: 0 }
    this.openFrames.set(id, { step, kind, text: '', sealed: false })
    return [
      ...opened,
      streamStartOp(turn, step, kind, id, this.now()),
      appendOp(turn, step, id, kind, 0, delta, this.now()),
      ...this.advance(created, delta),
    ]
  }

  private advance(open: Streaming, delta: string): AgentEvent[] {
    const emitted = open.emitted + delta.length
    const frame = this.openFrames.get(open.id)
    if (frame !== undefined) frame.text += delta
    const opened = open.since === 0
    const since = opened ? this.o.now() : open.since
    this.streaming = { ...open, emitted, since }
    this.lastStream = this.streaming
    if (!opened) return []
    return [
      agentUpdated(
        {
          activity: 'turn',
          agent: {
            phase: {
              kind: 'streaming',
              turnId: this.turn,
              step: this.step,
              stepId: open.step,
              stream: open.kind === 'text' ? 'assistant' : 'thinking',
              since,
            },
          },
        },
        this.now(),
      ),
    ]
  }

  toolInput(call: ToolInputEvent): AgentEvent[] {
    if (!this.turnOpen || this.tools.has(call.toolCallId)) return []
    const at = this.o.now()
    const held = this.inputs.get(call.toolCallId)
    if (held !== undefined && !call.final && !this.inputCheckDue(held, at)) {
      this.inputs.set(call.toolCallId, { ...held, args: call.args })
      return []
    }
    const current = serializeInput(call.args)
    if (held !== undefined && current !== null && current.json === held.sent) {
      this.inputs.set(call.toolCallId, { ...held, args: call.args, checkedAt: at })
      return []
    }
    if (held !== undefined && !call.final && current !== null && this.inputGrowthSmall(held, at, current)) {
      this.inputs.set(call.toolCallId, { ...held, args: call.args, checkedAt: at })
      return []
    }
    const sealed = this.sealStream()
    this.streaming = null
    const opened = [...sealed, ...(held === undefined ? this.placeTool(call.toolCallId) : [])]
    const turn = held?.turnId ?? turnId(this.turn)
    const step = held?.stepId ?? this.toolStepOf(call.toolCallId)
    const pending: PendingInput = {
      frameId: held?.frameId ?? `tool.${call.toolCallId}`,
      turnId: turn,
      stepId: step,
      toolName: call.toolName,
      args: call.args,
      sent: current?.json ?? null,
      sentBytes: current?.bytes ?? null,
      sentAt: at,
      checkedAt: at,
    }
    this.inputs.set(call.toolCallId, pending)
    return [...opened, this.pendingInputOp(call.toolCallId, pending, true)]
  }

  private inputCheckDue(pending: PendingInput, at: number): boolean {
    return at - pending.sentAt >= TOOL_INPUT_INTERVAL_MS && at - pending.checkedAt >= TOOL_INPUT_INTERVAL_MS
  }

  private inputGrowthSmall(pending: PendingInput, at: number, current: SerializedInput): boolean {
    if (pending.sentBytes === null) return false
    if (at - pending.sentAt >= TOOL_INPUT_MAX_WAIT_MS) return false
    return current.bytes - pending.sentBytes < TOOL_INPUT_MIN_GROWTH_BYTES
  }

  private pendingInputOp(toolCallId: string, pending: PendingInput, streaming: boolean): AgentEvent {
    return itemStarted(
      pending.turnId,
      pending.stepId,
      {
        kind: 'tool',
        frameId: pending.frameId,
        toolCallId,
        name: pending.toolName,
        state: 'running',
        input: pending.args as OmpToolInputOf,
        ...(streaming ? { inputPending: true as const } : {}),
      },
      this.now(),
    )
  }

  private settleInputs(): AgentEvent[] {
    const ops: AgentEvent[] = []
    for (const [toolCallId, pending] of this.inputs) {
      if (!this.tools.has(toolCallId)) ops.push(this.pendingInputOp(toolCallId, pending, false))
    }
    this.inputs.clear()
    return ops
  }

  toolStart(call: {
    readonly toolCallId: string
    readonly toolName: string
    readonly args: unknown
    readonly intent?: string
  }): AgentEvent[] {
    if (!this.turnOpen) return []
    const sealed = this.sealStream()
    this.streaming = null
    const turn = turnId(this.turn)
    const id = `tool.${call.toolCallId}`
    const streamed = this.inputs.has(call.toolCallId) || this.toolSteps.has(call.toolCallId)
    const opened = [...sealed, ...(streamed ? [] : this.placeTool(call.toolCallId))]
    const step = this.toolStepOf(call.toolCallId)
    this.inputs.delete(call.toolCallId)
    this.tools.set(call.toolCallId, id)
    this.args.set(call.toolCallId, call.args)
    if (call.intent !== undefined && call.intent !== '') this.intents.set(call.toolCallId, call.intent)
    return [
      ...opened,
      itemStarted(
        turn,
        step,
        {
          kind: 'tool',
          frameId: id,
          toolCallId: call.toolCallId,
          name: call.toolName,
          state: 'running',
          input: call.args as OmpToolInputOf,
          ...(call.intent === undefined || call.intent === '' ? {} : { intent: call.intent }),
        },
        this.now(),
      ),
    ]
  }

  toolUpdate(call: {
    readonly toolCallId: string
    readonly toolName: string
    readonly partial: unknown
  }): AgentEvent[] {
    if (!this.turnOpen) return []
    const turn = turnId(this.turn)
    const step = this.toolStepOf(call.toolCallId)
    const id = this.tools.get(call.toolCallId) ?? `tool.${call.toolCallId}`
    const args = this.args.get(call.toolCallId)
    const intent = this.intents.get(call.toolCallId)
    return [
      itemStarted(
        turn,
        step,
        {
          kind: 'tool',
          frameId: id,
          toolCallId: call.toolCallId,
          name: call.toolName,
          state: 'running',
          ...(args === undefined ? {} : { input: args as OmpToolInputOf }),
          ...(intent === undefined ? {} : { intent }),
          output: call.partial as OmpToolOutputOf,
          ...refsOf(call.toolName, call.partial),
        },
        this.now(),
      ),
    ]
  }

  toolEnd(call: {
    readonly toolCallId: string
    readonly toolName: string
    readonly result: unknown
    readonly isError?: boolean
  }): AgentEvent[] {
    if (!this.turnOpen) return []
    const turn = turnId(this.turn)
    const step = this.toolStepOf(call.toolCallId)
    const id = this.tools.get(call.toolCallId) ?? `tool.${call.toolCallId}`
    const failed = call.isError === true
    const args = this.args.get(call.toolCallId)
    const intent = this.intents.get(call.toolCallId)
    return [
      itemCompleted(
        turn,
        step,
        {
          kind: 'tool',
          frameId: id,
          toolCallId: call.toolCallId,
          name: call.toolName,
          state: failed ? 'error' : 'done',
          ...(args === undefined ? {} : { input: args as OmpToolInputOf }),
          ...(intent === undefined ? {} : { intent }),
          output: call.result as OmpToolOutputOf,
          ...(failed ? { error: textOf(call.result) } : {}),
          ...refsOf(call.toolName, call.result),
        },
        this.now(),
      ),
    ]
  }

  turnEnd(
    outcome: 'completed' | 'cancelled' | 'failed',
    message: string | null,
    usage?: { readonly input: number; readonly output: number; readonly cacheRead: number },
  ): AgentEvent[] {
    if (!this.turnOpen) return []
    const turn = turnId(this.turn)
    const at = this.now()
    const ops: AgentEvent[] = [
      ...this.closeRetry(outcome),
      ...this.completeOpenFrames(turn, at),
      ...this.settleInputs(),
    ]
    if (this.stepOpen) {
      ops.push(
        this.closeStepOp(outcome === 'failed' ? 'failed' : outcome === 'cancelled' ? 'interrupted' : 'completed', at),
      )
    }
    ops.push(
      runCompleted(
        {
          kind: 'turn',
          turnId: turn,
          ordinal: this.turn,
          state: outcome === 'failed' ? 'failed' : outcome === 'cancelled' ? 'cancelled' : 'completed',
          origin: this.origin,
          ...(this.prompt === undefined ? {} : { prompt: this.prompt }),
          startedAt: this.startedAt,
          endedAt: at,
          ...(this.promptId === undefined ? {} : { triggerPromptId: this.promptId }),
          ...(this.attachmentIds.length > 0 ? { attachmentIds: this.attachmentIds } : {}),
          ...(message === null ? {} : { error: message }),
          ...(usage === undefined
            ? {}
            : {
                usage: {
                  inputTokens: usage.input,
                  outputTokens: usage.output,
                  cachedTokens: usage.cacheRead,
                },
              }),
        },
        outcome,
        at,
      ),
    )
    ops.push(agentUpdated({ activity: 'idle' }, at))
    this.abandonTurn()
    return ops
  }

  private sealStream(): AgentEvent[] {
    const open = this.streaming
    if (open === null) return []
    this.streaming = null
    const frame = this.openFrames.get(open.id)
    if (frame === undefined) return []
    frame.sealed = true
    return [
      itemCompleted(
        turnId(this.turn),
        frame.step,
        open.kind === 'text'
          ? { kind: 'text', role: 'assistant', frameId: open.id, text: frame.text }
          : { kind: 'thinking', frameId: open.id, text: frame.text },
        this.now(),
      ),
    ]
  }

  private completeOpenFrames(turn: string, at: string): AgentEvent[] {
    const events: AgentEvent[] = []
    for (const [frameId, open] of this.openFrames) {
      if (open.sealed) continue
      events.push(
        itemCompleted(
          turn,
          open.step,
          open.kind === 'text'
            ? { kind: 'text', role: 'assistant', frameId, text: open.text }
            : { kind: 'thinking', frameId, text: open.text },
          at,
        ),
      )
    }
    this.openFrames.clear()
    return events
  }

  toolFallback(call: {
    readonly toolCallId: string
    readonly toolName: string
    readonly ended: boolean | null
  }): AgentEvent[] {
    if (!this.turnOpen) return []
    const turn = turnId(this.turn)
    const known = this.tools.get(call.toolCallId)
    const id = known ?? `tool.${call.toolCallId}`
    let opened: AgentEvent[] = []
    if (known === undefined) {
      this.streaming = null
      if (!this.inputs.has(call.toolCallId) && !this.toolSteps.has(call.toolCallId)) {
        opened = this.placeTool(call.toolCallId)
      }
      this.inputs.delete(call.toolCallId)
      this.tools.set(call.toolCallId, id)
    }
    const step = this.toolStepOf(call.toolCallId)
    const args = this.args.get(call.toolCallId)
    const state: 'running' | 'done' | 'error' = call.ended === null ? 'running' : call.ended ? 'error' : 'done'
    const frame = {
      kind: 'tool' as const,
      frameId: id,
      toolCallId: call.toolCallId,
      name: call.toolName,
      state,
      ...(args === undefined ? {} : { input: args as OmpToolInputOf }),
      output: { content: [{ type: 'text', text: TOOL_FALLBACK_TEXT }] },
      ...(state === 'error' ? { error: TOOL_FALLBACK_TEXT } : {}),
    }
    const at = this.now()
    return [...opened, state === 'running' ? itemStarted(turn, step, frame, at) : itemCompleted(turn, step, frame, at)]
  }

  abandonTurn(): void {
    this.turnOpen = false
    this.retrySlot = null
    this.turnAttachments = []
    this.stepOpen = false
    this.stepUsed = false
    this.stepSealed = false
    this.streamFrames = 0
    this.streaming = null
    this.openFrames.clear()
    this.tools.clear()
    this.toolSteps.clear()
    this.args.clear()
    this.intents.clear()
    this.inputs.clear()
    this.promptId = undefined
  }

  notice(level: 'error' | 'warning', message: string, source?: string): AgentEvent[] {
    if (!this.turnOpen) return []
    const turn = turnId(this.turn)
    const step = stepId(turn, this.step)
    const id = frameId(step, this.frame)
    this.frame += 1
    return [
      noticeRaised(
        turn,
        step,
        { kind: 'notice', frameId: id, level, message, ...(source === undefined ? {} : { source }) },
        this.now(),
      ),
    ]
  }

  retryStart(input: { readonly attempt: number; readonly maxAttempts: number; readonly error: string }): AgentEvent[] {
    if (!this.turnOpen) return []
    const slot = this.retrySlot ?? this.openRetrySlot()
    const errors = input.error.trim() === '' ? slot.notice.errors : [...slot.notice.errors, retryErrorText(input.error)]
    return this.writeRetry(
      { ...slot, notice: { state: 'running', attempt: input.attempt, maxAttempts: input.maxAttempts, errors } },
      true,
    )
  }

  retryEnd(input: { readonly success: boolean; readonly attempt: number; readonly finalError: string }): AgentEvent[] {
    if (!this.turnOpen) return []
    if (this.retrySlot === null && input.success) return []
    const slot = this.retrySlot ?? this.openRetrySlot()
    const state = retryEndState(input.success, input.finalError)
    const errors =
      state === 'failed' && input.finalError.trim() !== ''
        ? [...slot.notice.errors, retryErrorText(input.finalError)]
        : slot.notice.errors
    const attempt = input.attempt > 0 ? input.attempt : slot.notice.attempt
    const maxAttempts = Math.max(slot.notice.maxAttempts, attempt)
    return this.writeRetry({ ...slot, notice: { state, attempt, maxAttempts, errors } }, false)
  }

  private closeRetry(outcome: 'completed' | 'cancelled' | 'failed'): AgentEvent[] {
    const slot = this.retrySlot
    if (slot === null) return []
    const state = outcome === 'completed' ? 'recovered' : outcome === 'cancelled' ? 'cancelled' : 'failed'
    return this.writeRetry({ ...slot, notice: { ...slot.notice, state } }, false)
  }

  private openRetrySlot(): RetrySlot {
    const turn = turnId(this.turn)
    const step = stepId(turn, this.step)
    const id = frameId(step, this.frame)
    this.frame += 1
    return {
      turnId: turn,
      stepId: step,
      frameId: id,
      notice: { state: 'running', attempt: 0, maxAttempts: 0, errors: [] },
    }
  }

  private writeRetry(slot: RetrySlot, open: boolean): AgentEvent[] {
    this.retrySlot = open ? slot : null
    const { notice } = slot
    return [
      noticeRaised(
        slot.turnId,
        slot.stepId,
        {
          kind: 'notice',
          frameId: slot.frameId,
          level: notice.state === 'failed' ? 'error' : 'warning',
          message: retryMessageOf(notice),
          source: RETRY_NOTICE_SOURCE,
          detail: { retry: notice },
        },
        this.now(),
      ),
    ]
  }

  compactionStart(input: { readonly reason?: unknown; readonly action?: unknown }): AgentEvent[] {
    const markerId = this.nextCompactionId()
    const at = this.now()
    this.compactionOpen = { id: markerId, at }
    const reason = compactionReasonSchema.safeParse(input.reason)
    const action = compactionActionSchema.safeParse(input.action)
    return this.marker({
      markerId,
      at,
      marker: 'compaction',
      payload: {
        state: 'running',
        ...(reason.success ? { reason: reason.data } : {}),
        ...(action.success ? { action: action.data } : {}),
      } satisfies CompactionMarkerPayload,
    })
  }

  compactionEnd(payload: CompactionMarkerPayload | null): AgentEvent[] {
    const open = this.compactionOpen ?? { id: this.nextCompactionId(), at: this.now() }
    this.compactionOpen = null
    if (payload === null) return [itemsRemoved([open.id], this.now())]
    return this.marker({ markerId: open.id, marker: 'compaction', payload, at: open.at })
  }

  private nextCompactionId(): string {
    this.compactionSeq += 1
    return `compaction-live-${String(this.compactionSeq)}`
  }

  marker(input: {
    readonly markerId: string
    readonly marker: string
    readonly payload?: unknown
    readonly at?: string
  }): AgentEvent[] {
    const item = {
      kind: 'marker' as const,
      markerId: input.markerId,
      marker: input.marker,
      at: input.at ?? this.now(),
      ...(input.payload === undefined ? {} : { payload: input.payload }),
    }
    return [input.marker === 'compaction' ? compacted(item, item.at) : markerRaised(item, item.at)]
  }
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  const content = (value as { readonly content?: unknown } | null)?.content ?? value
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as readonly { readonly type?: unknown; readonly text?: unknown }[])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join('\n')
}

function streamStartOp(turn: string, step: string, kind: 'text' | 'thinking', id: string, at: string): AgentEvent {
  return itemStarted(
    turn,
    step,
    kind === 'text'
      ? { kind: 'text', role: 'assistant', frameId: id, text: '' }
      : { kind: 'thinking', frameId: id, text: '' },
    at,
  )
}

function appendOp(
  turn: string,
  step: string,
  id: string,
  kind: 'text' | 'thinking',
  offset: number,
  chunk: string,
  at: string,
): AgentEvent {
  return itemDelta(turn, step, id, kind, at, chunk, offset)
}
