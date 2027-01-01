import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import { AppError, noopLogger } from '@poietica/foundation'
import type { EngineSession, EngineSessionEvent, OpenSessionSpec, SubmitInput } from '@poietica/runtime/contract'
import { type AgentEvent, EMPTY_THREAD_STATE, materialize, reduceAll } from '@poietica/runtime/model'
import { hashMediaRef, sha256Hex } from '../../projector/media'
import { wrapOmpSession } from '../omp-session-adapter'

const ABC_SHA = sha256Hex(Buffer.from('ABC'))
const NOW = 1_700_000_000_000

const SKILL_DIR = path.join(tmpdir(), 'poietica-queue-fixture-skill')
const SKILL_FILE = path.join(SKILL_DIR, 'SKILL.md')
if (!existsSync(SKILL_FILE)) {
  mkdirSync(SKILL_DIR, { recursive: true })
  writeFileSync(SKILL_FILE, '---\nname: review\ndescription: queue fixture skill\n---\n夹具技能正文。\n')
}

interface Call {
  readonly how: 'prompt' | 'customMessage' | 'steer' | 'followUp'
  readonly text: string
  readonly options?: Record<string, unknown>
}

interface Fixture {
  readonly session: EngineSession
  readonly events: EngineSessionEvent[]
  readonly steering: string[]
  readonly followUp: string[]
  readonly calls: Call[]
  readonly imageReads: { readonly count: number }
  syncQueue(): void
  messageStart(message: Record<string, unknown>): void
  installFollowUpGate(): void
  openFollowUpGate(): void
  dropPrompt(text: string): void
}

const BASE_SPEC: OpenSessionSpec = {
  key: 'queue',
  cwd: 'C:\\work',
  sessionFile: null,
  posture: 'ask',
  model: null,
  thinking: null,
}

const IMAGE_CHIP = '[Image]'
function chipOf(text: string, images: readonly unknown[] | undefined): string {
  if (text !== '') return text
  return (images?.length ?? 0) > 0 ? IMAGE_CHIP : ''
}

async function fixture(): Promise<Fixture> {
  const listeners: ((event: Record<string, unknown>) => void)[] = []
  const steering: string[] = []
  const followUp: string[] = []
  const calls: Call[] = []
  const imageReads = { count: 0 }
  let gate: Promise<void> | null = null
  let openGate: (() => void) | null = null
  let promptDropped: ((prompt: { text: string }) => void) | undefined

  const emitQueue = (): void => {
    for (const listener of listeners) {
      listener({ type: 'queue_update', steering: [...steering], followUp: [...followUp] })
    }
  }

  const agentSession = {
    sessionId: 'session-queue',
    sessionFile: 'session-queue.jsonl',
    settings: Settings.isolated(),
    messages: [],
    skills: [{ name: 'review', filePath: SKILL_FILE, baseDir: SKILL_DIR }],
    sessionManager: {
      getArtifactsDir: () => 'C:\\work\\artifacts',
      getSessionId: () => 'session-queue',
      getCwd: () => 'C:\\work',
    },
    subscribe(listener: (event: Record<string, unknown>) => void): () => void {
      listeners.push(listener)
      return () => undefined
    },
    prompt: async (text: string): Promise<boolean> => {
      calls.push({ how: 'prompt', text })
      return true
    },
    promptCustomMessage: async (
      message: Record<string, unknown>,
      options?: Record<string, unknown>,
    ): Promise<boolean> => {
      const chip = typeof options?.queueChipText === 'string' ? options.queueChipText : ''
      calls.push({ how: 'customMessage', text: chip, ...(options === undefined ? {} : { options }) })
      if (options?.streamingBehavior === 'steer') steering.push(chip)
      else followUp.push(chip)
      emitQueue()
      void message
      return true
    },
    steer: async (text: string, images?: readonly unknown[]): Promise<void> => {
      calls.push({ how: 'steer', text })
      steering.push(chipOf(text, images))
      emitQueue()
    },
    followUp: async (text: string, images?: readonly unknown[]): Promise<void> => {
      const held = gate
      if (held !== null) {
        gate = null
        await held
      }
      calls.push({ how: 'followUp', text })
      followUp.push(chipOf(text, images))
      emitQueue()
    },
    abort: async (): Promise<void> => undefined,
    dispose: async (): Promise<void> => undefined,
    setPromptDropped: (handler: ((prompt: { text: string }) => void) | undefined): void => {
      promptDropped = handler
    },
    setThinkingLevel: (): void => undefined,
    setSteeringMode: (): void => undefined,
    setFollowUpMode: (): void => undefined,
    getQueuedMessages: () => ({ steering: [...steering], followUp: [...followUp] }),
    removeQueuedMessage: (text: string, queue: 'steering' | 'followUp'): boolean => {
      const target = queue === 'steering' ? steering : followUp
      const at = text === '' ? target.indexOf(IMAGE_CHIP) : target.indexOf(text)
      if (at < 0) return false
      target.splice(at, 1)
      emitQueue()
      return true
    },
    getContextUsage: () => undefined,
    getLastAssistantMessage: () => undefined,
    getAvailableThinkingLevels: () => [],
  }

  const session = await wrapOmpSession({
    spec: BASE_SPEC,
    settings: agentSession.settings,
    agentSession,
    setToolUIContext: () => undefined,
    mcpManager: null,
    tools: new Map(),
    logger: noopLogger,
    subagentBus: null,
    initializeExtensions: async () => undefined,
    modelCatalog: () => null,
    model: null,
    thinking: null,
    mediaRef: hashMediaRef,
    loadImageFiles: async (images) => {
      imageReads.count += images.length
      return images.map((image) => ({ path: image.path, mime: image.mime, base64: 'QUJD' }))
    },
  })
  const events: EngineSessionEvent[] = []
  session.subscribe((event) => events.push(event))

  return {
    session,
    events,
    steering,
    followUp,
    calls,
    imageReads,
    syncQueue: emitQueue,
    messageStart: (message) => {
      for (const listener of listeners) listener({ type: 'message_start', message })
    },
    installFollowUpGate: () => {
      let open!: () => void
      gate = new Promise<void>((resolve) => {
        open = resolve
      })
      openGate = open
    },
    openFollowUpGate: () => {
      openGate?.()
    },
    dropPrompt: (text) => promptDropped?.({ text }),
  }
}

function submit(text: string, deliverAs: 'turn' | 'steer' | 'followUp' = 'turn', over: Partial<SubmitInput> = {}) {
  return { text, images: [], files: [], skills: [], deliverAs, ...over } satisfies SubmitInput
}

function eventsOf(events: readonly EngineSessionEvent[]): readonly AgentEvent[] {
  return events.flatMap((event) => (event.type === 'timeline' ? event.events : []))
}

function textFrames(events: readonly EngineSessionEvent[]): { readonly role: string; readonly text: string }[] {
  const state = materialize(reduceAll(EMPTY_THREAD_STATE, eventsOf(events)))
  const frames: { role: string; text: string }[] = []
  for (const item of state.items) {
    if (item.kind !== 'turn') continue
    if (item.prompt !== undefined) frames.push({ role: 'user', text: item.prompt })
    for (const step of item.steps)
      for (const frame of step.frames) if (frame.kind === 'text') frames.push({ role: frame.role, text: frame.text })
  }
  return frames
}

function userFramesOf(events: readonly EngineSessionEvent[]): { readonly text: string; readonly origin: unknown }[] {
  const state = materialize(reduceAll(EMPTY_THREAD_STATE, eventsOf(events)))
  const frames: { readonly text: string; readonly origin: unknown }[] = []
  for (const item of state.items) {
    if (item.kind !== 'turn') continue
    for (const step of item.steps) {
      for (const frame of step.frames) {
        if (frame.kind === 'text' && frame.role === 'user') frames.push({ text: frame.text, origin: frame.origin })
      }
    }
  }
  return frames
}

function textsOf(frames: readonly { readonly role: string; readonly text: string }[], text: string): number {
  return frames.filter((frame) => frame.text === text).length
}

function settled(events: readonly EngineSessionEvent[]) {
  return events.flatMap((event) => (event.type === 'queueSettled' ? [[event.ref, event.outcome]] : []))
}

describe('排队 / 插话链路', () => {
  test('忙时的 followUp 带上文件：omp 收到的正文 = 原文 + @路径 (文件名)', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    f.calls.length = 0
    await f.session.submit(submit('看这个文件', 'followUp', { files: [{ path: 'C:\\a.txt', name: 'a.txt' }] }))
    expect(f.calls.find((call) => call.how === 'followUp')?.text).toBe('看这个文件\n@"C:\\a.txt" (a.txt)')
    await f.session.cancel()
  })

  test('带文件的插话按投递正文认领，画出来的是用户原文并挂上附件', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('看这个文件', 'steer', { files: [{ path: 'C:\\a.txt', name: 'a.txt' }] }))
    expect(f.steering).toEqual(['看这个文件\n@"C:\\a.txt" (a.txt)'])
    const item = f.session.queue().items.find((entry) => entry.text === '看这个文件')!
    f.steering.splice(f.steering.indexOf('看这个文件\n@"C:\\a.txt" (a.txt)'), 1)
    f.syncQueue()
    f.messageStart({ role: 'user', content: '看这个文件\n@"C:\\a.txt" (a.txt)', timestamp: NOW + 1 })

    expect(textFrames(f.events).filter((frame) => frame.role === 'user' && frame.text === '看这个文件')).toHaveLength(1)
    expect(textFrames(f.events).some((frame) => frame.text.includes('@C:\\a.txt'))).toBe(false)
    const events = eventsOf(f.events)
    const named = events.flatMap((event) => (event.type === 'attachment.added' ? [event.attachment] : []))
    const claimed = events.flatMap((event) =>
      (event.type === 'item.started' || event.type === 'item.completed') &&
      event.frame.kind === 'text' &&
      event.frame.text === '看这个文件'
        ? [event.frame.attachmentIds]
        : [],
    )
    expect(named.map((attachment) => attachment.name)).toEqual(['a.txt'])
    expect(claimed).toContainEqual(named.map((attachment) => attachment.attachmentId))
    void item
    await f.session.cancel()
  })

  test('撤回中间那条：其余项原地不动，账本的 id 也不变；换层保留 ref', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('S1', 'steer', { ref: 'c-1' }))
    await f.session.submit(submit('F1', 'followUp'))
    await f.session.submit(submit('F2', 'followUp'))

    const before = f.session.queue().items
    const target = before.find((item) => item.text === 'F1')!
    await f.session.withdraw(target.id)
    expect(f.steering).toEqual(['S1'])
    expect(f.followUp).toEqual(['F2'])
    const after = f.session.queue().items
    expect(after.map((item) => item.text)).toEqual(['S1', 'F2'])
    for (const item of after) {
      expect(before.find((entry) => entry.id === item.id)?.text).toBe(item.text)
    }
    await f.session.moveQueued(after[0]!.id, 'followUp')
    expect(f.session.queue().items.find((entry) => entry.text === 'S1')?.ref).toBe('c-1')
    await f.session.cancel()
  })

  test('带技能的 followUp 换到 steer：走 promptCustomMessage，streamingBehavior 是 steer', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('带技能的一句', 'followUp', { skills: ['review'] }))
    f.calls.length = 0
    const item = f.session.queue().items.find((entry) => entry.text === '带技能的一句')!
    await f.session.moveQueued(item.id, 'steer')
    expect(f.calls.map((call) => call.how)).toEqual(['customMessage'])
    expect(f.calls[0]?.options?.streamingBehavior).toBe('steer')
    expect(f.steering).toEqual(['带技能的一句'])
    expect(f.followUp).toEqual([])
    await f.session.cancel()
  })

  test('忙时带技能的插话：技能消息开始时画出的用户帧带技能来源', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('再画一个', 'steer', { skills: ['review'] }))
    f.messageStart({
      role: 'custom',
      customType: 'skill-prompt',
      attribution: 'user',
      display: true,
      content: [{ type: 'text', text: '技能正文' }],
      details: { name: 'review', args: '再画一个' },
    })
    expect(userFramesOf(f.events)).toContainEqual({
      text: '再画一个',
      origin: { kind: 'user', skillActivations: [{ skillName: 'review' }] },
    })
    await f.session.cancel()
  })

  test('queue_update 与 message_start 的两种顺序都只画一次', async () => {
    for (const queueFirst of [true, false]) {
      const f = await fixture()
      await f.session.submit(submit('打底'))
      await f.session.submit(submit('一句steer', 'steer'))
      const item = f.session.queue().items.find((entry) => entry.text === '一句steer')!
      f.steering.splice(f.steering.indexOf('一句steer'), 1)
      if (queueFirst) f.syncQueue()
      f.messageStart({ role: 'user', content: '一句steer', timestamp: NOW + 1 })
      if (!queueFirst) f.syncQueue()
      f.syncQueue()
      expect(textsOf(textFrames(f.events), '一句steer')).toBe(1)
      expect(f.session.queue().items.some((entry) => entry.id === item.id)).toBe(false)
      await f.session.cancel()
    }
  })

  test('撤回一条 omp 已经取走的项：抛 engine.queue_item_consumed，按 delivered 报结局且仍然只上屏一次', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('已经取走', 'steer', { ref: 'c2' }))
    const item = f.session.queue().items.find((entry) => entry.text === '已经取走')!
    f.steering.splice(f.steering.indexOf('已经取走'), 1)

    const error: unknown = await f.session.withdraw(item.id).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(AppError)
    expect((error as AppError).code).toBe('engine.queue_item_consumed')
    expect(settled(f.events)).toEqual([['c2', 'delivered']])
    f.messageStart({ role: 'user', content: '已经取走', timestamp: NOW + 1 })
    expect(textsOf(textFrames(f.events), '已经取走')).toBe(1)
    await f.session.cancel()
  })

  test('第一条投递慢时，顺序仍然按提交先后落账与落队', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    f.calls.length = 0
    f.installFollowUpGate()
    const first = f.session.submit(submit('第一条', 'followUp'))
    const second = f.session.submit(submit('第二条', 'followUp'))
    await Bun.sleep(10)
    expect(f.session.queue().items).toEqual([])
    f.openFollowUpGate()
    await first
    await second
    expect(f.session.queue().items.map((item) => item.text)).toEqual(['第一条', '第二条'])
    expect(f.followUp).toEqual(['第一条', '第二条'])
    await f.session.cancel()
  })

  test('忙时带图的 followUp：队列快照不带像素，认领后附件先到、人话帧挂号', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('看这张图', 'followUp', { images: [{ path: 'C:\\a.png', mime: 'image/png' }] }))
    expect(f.imageReads.count).toBe(1)
    const queued = f.session.queue().items
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({ text: '看这张图', deliverAs: 'followUp' })
    expect(JSON.stringify(queued[0])).not.toContain('QUJD')

    const before = eventsOf(f.events).length
    f.followUp.splice(0, f.followUp.length)
    f.syncQueue()
    f.messageStart({ role: 'user', content: '看这张图', timestamp: NOW + 1 })

    const events = eventsOf(f.events).slice(before)
    const upsertAt = events.findIndex((event) => event.type === 'attachment.added')
    const frameAt = events.findIndex(
      (event) =>
        (event.type === 'item.started' || event.type === 'item.completed') &&
        event.frame.kind === 'text' &&
        event.frame.text === '看这张图',
    )
    expect(upsertAt).toBeGreaterThanOrEqual(0)
    expect(frameAt).toBeGreaterThan(upsertAt)
    const upsert = events[upsertAt]
    const frame = events[frameAt]
    if (
      upsert?.type !== 'attachment.added' ||
      (frame?.type !== 'item.started' && frame?.type !== 'item.completed') ||
      frame.frame.kind !== 'text'
    )
      throw new Error('unreachable')
    expect(upsert.attachment.source).toEqual({ kind: 'blob', sha256: ABC_SHA })
    expect(frame.frame.attachmentIds).toEqual([upsert.attachment.attachmentId])
    expect(f.imageReads.count).toBe(1)
    await f.session.cancel()
  })
})

describe('排队项结局', () => {
  test('取走报 delivered 且只报一次；丢弃报 dropped 并从队列摘掉；无 ref 不报', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('第二句', 'followUp', { ref: 'c2' }))
    await f.session.submit(submit('无号', 'followUp'))
    expect(settled(f.events)).toEqual([])
    f.followUp.length = 0
    f.syncQueue()
    f.messageStart({ role: 'user', content: '第二句', timestamp: NOW + 2 })
    expect(settled(f.events)).toEqual([['c2', 'delivered']])

    await f.session.submit(submit('被丢的', 'followUp', { ref: 'c3' }))
    f.dropPrompt('被丢的')
    expect(settled(f.events)).toEqual([
      ['c2', 'delivered'],
      ['c3', 'dropped'],
    ])
    expect(f.session.queue().items.some((entry) => entry.text === '被丢的')).toBe(false)
    await f.session.cancel()
  })
})
