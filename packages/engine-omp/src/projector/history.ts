import {
  type AgentEvent,
  type AgentRef,
  EMPTY_THREAD_STATE,
  type OmpToolInputOf,
  type OmpToolOutputOf,
  reduceAll,
  snapshotOf,
  stepId,
  type TranscriptAttachment,
  type TranscriptPage,
  type TurnOutlineEntry,
  turnId,
} from '@poietica/runtime/model'
import { isGoalContinuationMessage, isUserSkillMessage, splitWireText } from '../session/prompt'
import { agentRefsOf } from './agent-refs'
import { compactionPayloadOf } from './compaction'
import {
  attachmentAdded,
  compacted,
  itemCompleted,
  itemStarted,
  runCompleted,
  runStarted,
  stepCompleted,
} from './events'
import { assistantFrameId, extraFrameId, interjectionFrameId } from './frame-ids'
import { FILE_MEDIA_TYPE } from './live'
import { hashMediaRef, type MediaRef } from './media'
import { GOAL_CONTINUATION_ORIGIN, type TurnOrigin, userOrigin } from './origin'

export interface OmpMessage {
  readonly role?: string
  readonly timestamp?: number
  readonly duration?: number
  readonly completedAt?: number
  readonly content?: unknown
  readonly customType?: string
  readonly attribution?: string
  readonly details?: unknown
  readonly display?: boolean
  readonly toolCallId?: string
  readonly isError?: boolean
  readonly summary?: string
  readonly stopReason?: string
  readonly steering?: boolean
  readonly shortSummary?: string
  readonly tokensBefore?: number
  readonly tokensAfter?: number
  readonly method?: string
  readonly warning?: string
}

export interface HistoryPageOptions {
  readonly pageSize?: number
  readonly throughTurnId?: string
  readonly isTurnOpen?: boolean
  readonly openTurnAttachments?: readonly TranscriptAttachment[]
  readonly mediaRef?: MediaRef
}

interface ScreenResult {
  readonly content: unknown
  readonly details: unknown
  readonly isError: boolean
}

interface OpenTurn {
  readonly opening: OmpMessage
  readonly prompt: OmpMessage | null
  readonly steps: OmpMessage[]
  readonly compactions: OmpMessage[]
  closedAt: number | null
  heardAt: number | null
  lastStop: string | undefined
}

interface ScreenTurn {
  readonly turn: number
  readonly opening: OmpMessage
  readonly prompt: OmpMessage | null
  readonly steps: readonly OmpMessage[]
  readonly compactions: readonly OmpMessage[]
  readonly openedAt: string
  readonly endedAt: string | null
  readonly state: 'running' | 'completed'
  readonly results: ReadonlyMap<string, ScreenResult>
}

type ScreenBlock =
  | { readonly kind: 'text'; readonly text: string; readonly index: number }
  | { readonly kind: 'thinking'; readonly text: string; readonly index: number }
  | {
      readonly kind: 'tool'
      readonly callId: string
      readonly name: string
      readonly arguments: unknown
      readonly intent?: string
    }

export function projectHistoryPage(
  messages: readonly OmpMessage[],
  beforeTurnId: string | null,
  o: HistoryPageOptions = {},
): TranscriptPage {
  const pageSize = o.pageSize ?? 20
  const { leading, turns } = screenTurns(messages, o.isTurnOpen === true)
  const before = beforeTurnId === null ? Number.POSITIVE_INFINITY : turnOrdinalOf(beforeTurnId)
  const older = turns.filter((entry) => entry.turn < before)
  const through = o.throughTurnId === undefined ? 0 : turnOrdinalOf(o.throughTurnId)
  const reach = through > 0 ? Math.min(older.length - pageSize, through - 1) : older.length - pageSize
  const window = older.slice(Math.max(0, reach))
  const head = window.length === older.length ? compactionOps(0, leading) : []
  const ops = [
    ...head,
    ...window.flatMap((entry) => [
      ...turnOps(entry, o.openTurnAttachments ?? [], o.mediaRef ?? hashMediaRef),
      ...compactionOps(entry.turn, entry.compactions),
    ]),
  ]
  const snapshot = snapshotOf(reduceAll(EMPTY_THREAD_STATE, ops))
  return {
    items: snapshot.items,
    tasks: [],
    interactions: [],
    attachments: snapshot.attachments,
    todos: [],
    prompts: [],
    meta: {},
    hasMoreOlder: older.length > window.length,
    ...(beforeTurnId === null ? { outline: outlineOf(turns) } : {}),
  }
}

const OUTLINE_PROMPT_CHARS = 200
const OUTLINE_REPLY_CHARS = 280

function clip(text: string, limit: number): string {
  const trimmed = text.trim()
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit)}…`
}

function replyPreviewOf(steps: readonly OmpMessage[]): string {
  const said: string[] = []
  let length = 0
  for (const message of steps) {
    if (length >= OUTLINE_REPLY_CHARS) break
    if (message.role !== 'assistant') continue
    for (const block of contentOf(message)) {
      if (block.kind !== 'text') continue
      said.push(block.text)
      length += block.text.length
    }
  }
  let reply = said.length === 0 ? '' : (said[0] ?? '')
  for (let index = 1; index < said.length; index += 1) reply = `${reply}\n\n${said[index] ?? ''}`
  return clip(reply, OUTLINE_REPLY_CHARS)
}

function outlineOf(turns: readonly ScreenTurn[]): TurnOutlineEntry[] {
  const outline: TurnOutlineEntry[] = []
  for (const entry of turns) {
    if (isGoalContinuationMessage(entry.opening)) continue
    const reply = replyPreviewOf(entry.steps)
    outline.push({
      turnId: turnId(entry.turn),
      ordinal: entry.turn,
      prompt: entry.prompt === null ? '' : clip(promptTextOf(entry.prompt), OUTLINE_PROMPT_CHARS),
      ...(reply === '' ? {} : { reply }),
    })
  }
  return outline
}

export function turnOpenings(messages: readonly OmpMessage[]): readonly OmpMessage[] {
  return screenTurns(messages, false).turns.map((entry) => entry.opening)
}

export function lastTurnOrdinal(messages: readonly OmpMessage[]): number {
  return screenTurns(messages, false).turns.at(-1)?.turn ?? 0
}

function turnOrdinalOf(id: string): number {
  const n = Number(id.replace(/^t/, ''))
  return Number.isFinite(n) ? n : 0
}

function screenTurns(
  messages: readonly OmpMessage[],
  isTurnOpen: boolean,
): { readonly leading: readonly OmpMessage[]; readonly turns: ScreenTurn[] } {
  const results = resultsOf(messages)
  const acc: TurnAcc = {
    turns: [],
    leading: [],
    open: null,
    blankTurn,
    seal: () => sealTurn(acc, results),
  }
  for (const message of messages) absorb(acc, message)
  acc.seal()
  const { turns, leading } = acc
  const newest = turns.at(-1)
  return {
    leading,
    turns:
      newest !== undefined && isTurnOpen
        ? [...turns.slice(0, -1), { ...newest, state: 'running', endedAt: null }]
        : turns,
  }
}

interface TurnAcc {
  readonly turns: ScreenTurn[]
  readonly leading: OmpMessage[]
  readonly blankTurn: (opening: OmpMessage, prompt: OmpMessage | null) => OpenTurn
  readonly seal: () => void
  open: OpenTurn | null
}

function sealTurn(acc: TurnAcc, results: Map<string, ScreenResult>): void {
  const held = acc.open
  if (held === null) return
  acc.open = null
  acc.turns.push({
    turn: acc.turns.length + 1,
    opening: held.opening,
    prompt: held.prompt,
    steps: held.steps,
    compactions: held.compactions,
    openedAt: stampOf(held.prompt ?? held.opening),
    endedAt: held.closedAt === null ? null : new Date(held.closedAt).toISOString(),
    state: 'completed',
    results,
  })
}

function absorb(acc: TurnAcc, message: OmpMessage): void {
  const role = roleOf(message)
  if (role === 'skip') return
  if (role === 'compaction') {
    if (acc.open === null) acc.leading.push(message)
    else acc.open.compactions.push(message)
    return
  }
  if (role === 'heard') {
    if (acc.open !== null) acc.open.heardAt = laterOf(acc.open.heardAt, closedAtOf(message))
    return
  }
  if (role === 'prompt' && acc.open !== null && interjects(acc.open, message)) {
    acc.open.steps.push(message)
    return
  }
  if (role !== null) {
    acc.seal()
    acc.open = acc.blankTurn(message, role === 'prompt' ? message : null)
    return
  }
  if (acc.open === null) acc.open = acc.blankTurn(message, null)
  acc.open.steps.push(message)
  acc.open.closedAt = laterOf(acc.open.closedAt, closedAtOf(message))
  acc.open.heardAt = laterOf(acc.open.heardAt, closedAtOf(message))
  acc.open.lastStop = message.stopReason
}

function blankTurn(opening: OmpMessage, prompt: OmpMessage | null): OpenTurn {
  return { opening, prompt, steps: [], compactions: [], closedAt: null, heardAt: null, lastStop: undefined }
}

function interjects(open: OpenTurn, message: OmpMessage): boolean {
  if (open.lastStop === 'aborted' || open.lastStop === 'error') return false
  if (message.steering === true) return true
  const submitted = message.timestamp
  return (
    open.heardAt !== null && typeof submitted === 'number' && Number.isFinite(submitted) && submitted < open.heardAt
  )
}

function roleOf(message: OmpMessage): 'prompt' | 'continuation' | 'compaction' | 'heard' | 'skip' | null {
  if (isGoalContinuationMessage(message)) return 'continuation'
  if (message.role === 'toolResult') return 'heard'
  if (message.role === 'developer') return 'heard'
  if (!isVisible(message)) return 'skip'
  if (isHarnessNotice(message)) return 'heard'
  if (message.role === 'user' || isUserSkillMessage(message)) return 'prompt'
  return message.role === 'compactionSummary' ? 'compaction' : null
}

function resultsOf(messages: readonly OmpMessage[]): Map<string, ScreenResult> {
  const results = new Map<string, ScreenResult>()
  for (const message of messages) {
    if (message.role !== 'toolResult') continue
    const callId = message.toolCallId
    if (typeof callId === 'string' && callId !== '') {
      results.set(callId, { content: message.content, details: message.details, isError: message.isError === true })
    }
  }
  return results
}

const HARNESS_NOTICE_TYPES: ReadonlySet<string> = new Set(['async-result', 'launch-completion', 'lsp-late-diagnostic'])
const HARNESS_TAG_OPENING = /^\s*<\s*(?:irc|system-[a-z][a-z-]*)(?![\w-])/i

function isHarnessNotice(message: OmpMessage): boolean {
  if (message.role !== 'custom') return false
  if (typeof message.customType === 'string' && HARNESS_NOTICE_TYPES.has(message.customType)) return true
  return HARNESS_TAG_OPENING.test(leadingTextOf(message.content))
}

function leadingTextOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const first = (content as readonly { readonly type?: unknown; readonly text?: unknown }[]).find(
    (block) => block.type === 'text' && typeof block.text === 'string',
  )
  return typeof first?.text === 'string' ? first.text : ''
}

function isVisible(message: OmpMessage): boolean {
  return message.display !== false
}

function compactionOps(turn: number, compactions: readonly OmpMessage[]): AgentEvent[] {
  return compactions.map((message, index): AgentEvent => {
    const at = stampOf(message)
    return compacted(
      {
        kind: 'marker',
        markerId: `compaction-${String(turn)}-${String(index + 1)}`,
        marker: 'compaction',
        at,
        payload: compactionPayloadOf(message),
      },
      at,
    )
  })
}

function turnOps(
  entry: ScreenTurn,
  openTurnAttachments: readonly TranscriptAttachment[],
  mediaRef: MediaRef,
): AgentEvent[] {
  const turn = turnId(entry.turn)
  const attached = [
    ...promptImagesOf(entry, openTurnAttachments, mediaRef),
    ...(entry.prompt === null ? [] : filesOf(entry.prompt, entry.openedAt)),
  ]
  const ops: AgentEvent[] = [
    ...attached,
    ...turnEvents(
      entry,
      attached.map((event) => event.attachment.attachmentId),
    ),
  ]
  const seen = { assistant: -1, extra: -1, interjections: 0 }
  const cursor = { step: 0 }
  for (const message of entry.steps) emitMessage(entry, message, ops, cursor, seen, turn, mediaRef)
  return entry.state === 'running' ? markLastStepRunning(ops, turn) : ops
}

interface StepCursor {
  step: number
}

function emitMessage(
  entry: ScreenTurn,
  message: OmpMessage,
  ops: AgentEvent[],
  cursor: StepCursor,
  seen: { assistant: number; extra: number; interjections: number },
  turn: string,
  mediaRef: MediaRef,
): void {
  if (roleOf(message) === 'prompt') {
    seen.interjections += 1
    ops.push(...interjectionOps(turn, cursor.step, message, interjectionFrameId(turn, seen.interjections), mediaRef))
    cursor.step += 1
    return
  }
  const idOf = frameIdsOf(turn, message, seen)
  const at = stampOf(message)
  const done = closedIsoOf(message)
  const blocks = shownBlocksOf(entry, message)
  if (blocks.length === 0) return
  ops.push(stepCompleted(turn, stepHeader(turn, cursor.step, 'completed', at, done), done))
  let frame = 0
  for (const block of blocks) {
    if (block.kind === 'tool') {
      if (frame > 0) {
        cursor.step += 1
        frame = 0
        ops.push(stepCompleted(turn, stepHeader(turn, cursor.step, 'completed', at, done), done))
      }
      ops.push(toolEvent(turn, cursor.step, block, entry.results.get(block.callId), at))
      continue
    }
    ops.push(frameEvent(turn, cursor.step, idOf(block.index), block, at))
    frame += 1
  }
  cursor.step += 1
}

function frameIdsOf(
  turn: string,
  message: OmpMessage,
  seen: { assistant: number; extra: number },
): (block: number) => string {
  if (message.role === 'assistant') {
    seen.assistant += 1
    const ordinal = seen.assistant
    return (block) => assistantFrameId(turn, ordinal, block)
  }
  seen.extra += 1
  const ordinal = seen.extra
  return (block) => extraFrameId(turn, ordinal, block)
}

function interjectionOps(
  turn: string,
  step: number,
  message: OmpMessage,
  id: string,
  mediaRef: MediaRef,
): AgentEvent[] {
  const at = stampOf(message)
  const skills = skillNamesOf(message)
  const attached = [...imagesOf(message.content, at, mediaRef), ...filesOf(message, at)]
  const attachmentIds = attached.map((op) => op.attachment.attachmentId)
  const frame = {
    kind: 'text' as const,
    role: 'user' as const,
    frameId: id,
    text: promptTextOf(message),
    origin: userOrigin(skills),
    ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
  }
  return [
    stepCompleted(turn, stepHeader(turn, step, 'completed', at, at), at),
    ...attached,
    itemStarted(turn, stepId(turn, step), frame, at),
    itemCompleted(turn, stepId(turn, step), frame, at),
  ]
}

function shownBlocksOf(entry: ScreenTurn, message: OmpMessage): readonly ScreenBlock[] {
  const blocks = contentOf(message)
  if (entry.state === 'running') return blocks
  return blocks.filter((block) => block.kind !== 'tool' || entry.results.has(block.callId))
}

function markLastStepRunning(events: AgentEvent[], turn: string): AgentEvent[] {
  const at = events.findLastIndex(
    (event) => (event.type === 'step.completed' || event.type === 'step.started') && event.turnId === turn,
  )
  const event = at < 0 ? undefined : events[at]
  if (event === undefined || event.type !== 'step.completed') return events
  const { endedAt: _dropped, ...step } = event.step
  return events.map((entry, index): AgentEvent =>
    index === at ? { ...event, type: 'step.started', step: { ...step, state: 'running' } } : entry,
  )
}

function turnEvents(entry: ScreenTurn, attachmentIds: readonly string[]): AgentEvent[] {
  const skills = entry.prompt === null ? [] : skillNamesOf(entry.prompt)
  const header = {
    kind: 'turn' as const,
    turnId: turnId(entry.turn),
    ordinal: entry.turn,
    state: 'running' as const,
    origin: originOf(entry, skills),
    ...(entry.prompt === null ? {} : { prompt: promptTextOf(entry.prompt) }),
    startedAt: entry.openedAt,
    ...(attachmentIds.length === 0 ? {} : { attachmentIds: [...attachmentIds] }),
  }
  if (entry.endedAt === null) return [runStarted(header, entry.openedAt)]
  const finished = { ...header, state: entry.state, endedAt: entry.endedAt }
  return [runStarted(header, entry.openedAt), runCompleted(finished, 'completed', entry.endedAt)]
}

function originOf(entry: ScreenTurn, skills: readonly string[]): TurnOrigin {
  if (isGoalContinuationMessage(entry.opening)) return GOAL_CONTINUATION_ORIGIN
  return userOrigin(skills)
}

function skillNamesOf(message: OmpMessage): readonly string[] {
  const name = detailsField(message, 'name')
  return typeof name === 'string' && name !== '' ? [name] : []
}

function promptTextOf(message: OmpMessage): string {
  const prompt = detailsField(message, 'prompt')
  const args = detailsField(message, 'args')
  if (typeof prompt === 'string' && prompt !== '') return prompt
  if (typeof args === 'string' && args !== '') return args
  return message.role === 'user' ? splitWireText(textOf(message.content)).text : textOf(message.content)
}

function detailsField(message: OmpMessage, key: string): unknown {
  const details = message.details
  return typeof details === 'object' && details !== null ? Reflect.get(details, key) : undefined
}

function stepHeader(turn: string, ordinal: number, state: 'running' | 'completed', startedAt: string, endedAt: string) {
  return { kind: 'step' as const, stepId: stepId(turn, ordinal), turnId: turn, ordinal, state, startedAt, endedAt }
}

function frameEvent(
  turn: string,
  step: number,
  id: string,
  block: Extract<ScreenBlock, { kind: 'text' | 'thinking' }>,
  at: string,
): AgentEvent {
  return itemCompleted(
    turn,
    stepId(turn, step),
    block.kind === 'text'
      ? { kind: 'text', role: 'assistant', frameId: id, text: block.text }
      : { kind: 'thinking', frameId: id, text: block.text },
    at,
  )
}

function agentRefsField(name: string, details: unknown): { readonly agentRefs?: readonly AgentRef[] } {
  const agentRefs = agentRefsOf(name, { details })
  return agentRefs === undefined ? {} : { agentRefs }
}

function toolEvent(
  turn: string,
  step: number,
  block: Extract<ScreenBlock, { kind: 'tool' }>,
  result: ScreenResult | undefined,
  at: string,
): AgentEvent {
  const frame = {
    kind: 'tool' as const,
    frameId: `tool.${block.callId}`,
    toolCallId: block.callId,
    name: block.name,
    state: result === undefined ? ('running' as const) : result.isError ? ('error' as const) : ('done' as const),
    input: block.arguments as OmpToolInputOf,
    ...(block.intent === undefined ? {} : { intent: block.intent }),
    ...(result === undefined
      ? {}
      : {
          output: { content: result.content, details: result.details } as OmpToolOutputOf,
          ...(result.isError ? { error: textOf(result.content) } : {}),
          ...agentRefsField(block.name, result.details),
        }),
  }
  return result === undefined
    ? itemStarted(turn, stepId(turn, step), frame, at)
    : itemCompleted(turn, stepId(turn, step), frame, at)
}

function contentOf(message: OmpMessage): readonly ScreenBlock[] {
  const content = message.content
  if (typeof content === 'string') return content === '' ? [] : [{ kind: 'text', text: content, index: 0 }]
  if (!Array.isArray(content)) return []
  const blocks: ScreenBlock[] = []
  for (const [index, value] of (content as readonly Record<string, unknown>[]).entries()) {
    const parsed = blockOf(value, index)
    if (parsed !== undefined) blocks.push(parsed)
  }
  return blocks
}

function blockOf(block: Record<string, unknown>, index: number): ScreenBlock | undefined {
  const kind = block.type
  if (kind === 'text' && typeof block.text === 'string' && block.text !== '') {
    return { kind: 'text', text: block.text, index }
  }
  if (kind === 'thinking' && typeof block.thinking === 'string' && block.thinking !== '') {
    return { kind: 'thinking', text: block.thinking, index }
  }
  if (kind === 'toolCall' && typeof block.id === 'string' && block.id !== '') {
    const intent = typeof block.intent === 'string' && block.intent !== '' ? block.intent : undefined
    return {
      kind: 'tool',
      callId: block.id,
      name: typeof block.name === 'string' ? block.name : '',
      arguments: block.arguments,
      ...(intent === undefined ? {} : { intent }),
    }
  }
  return undefined
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return (value as readonly { readonly type?: unknown; readonly text?: unknown }[])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join('\n')
}

type AttachmentUpsert = Extract<AgentEvent, { type: 'attachment.added' }>

function promptImagesOf(
  entry: ScreenTurn,
  openTurnAttachments: readonly TranscriptAttachment[],
  mediaRef: MediaRef,
): AttachmentUpsert[] {
  const fromHistory = imagesOf(entry.prompt === null ? undefined : entry.prompt.content, entry.openedAt, mediaRef)
  if (entry.state !== 'running' || openTurnAttachments.length === 0) return fromHistory
  if (openTurnAttachments.length !== fromHistory.length) return fromHistory
  return openTurnAttachments.map((attachment) => attachmentAdded(attachment, entry.openedAt))
}

function imagesOf(content: unknown, stamp: string, mediaRef: MediaRef): AttachmentUpsert[] {
  if (!Array.isArray(content)) return []
  const ops: AttachmentUpsert[] = []
  for (const [index, value] of content.entries()) {
    const block = value as { readonly type?: unknown; readonly data?: unknown; readonly mimeType?: unknown }
    if (block.type !== 'image' || typeof block.data !== 'string' || block.data === '') continue
    const mediaType = typeof block.mimeType === 'string' ? block.mimeType : 'image/png'
    ops.push(
      attachmentAdded(
        {
          attachmentId: `${stamp}#${String(index)}`,
          mediaType,
          source: { kind: 'blob', sha256: mediaRef(block as { readonly data: string }) },
        },
        stamp,
      ),
    )
  }
  return ops
}

function filesOf(message: OmpMessage, stamp: string): AttachmentUpsert[] {
  if (message.role !== 'user') return []
  return splitWireText(textOf(message.content)).files.map((file, index): AttachmentUpsert =>
    attachmentAdded(
      {
        attachmentId: `${stamp}#f${String(index)}`,
        mediaType: FILE_MEDIA_TYPE,
        name: file.name,
      },
      stamp,
    ),
  )
}

function stampOf(message: OmpMessage): string {
  return typeof message.timestamp === 'number' && Number.isFinite(message.timestamp)
    ? new Date(message.timestamp).toISOString()
    : new Date(0).toISOString()
}

function closedAtOf(message: OmpMessage): number | undefined {
  const start = message.timestamp
  if (typeof start !== 'number' || !Number.isFinite(start)) return undefined
  const completed = message.completedAt
  if (typeof completed === 'number' && Number.isFinite(completed)) return Math.max(completed, start)
  const duration = message.duration
  return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? start + duration : start
}

function laterOf(held: number | null, stamp: number | undefined): number | null {
  if (stamp === undefined) return held
  return held === null ? stamp : Math.max(held, stamp)
}

function closedIsoOf(message: OmpMessage): string {
  const closed = closedAtOf(message)
  return closed === undefined ? stampOf(message) : new Date(closed).toISOString()
}
