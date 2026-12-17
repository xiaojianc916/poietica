import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import { type AgentEvent, EMPTY_THREAD_STATE, materialize, reduceAll } from '@poietica/agent-model'
import { AppError, noopLogger } from '@poietica/foundation'
import type { EngineSession, EngineSessionEvent, OpenSessionSpec, SubmitInput } from '@poietica/runtime-protocol'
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

function textsOf(frames: readonly { readonly role: string; readonly text: string }[], text: string): number {
  return frames.filter((frame) => frame.text === text).length
}

describe('排队 / 插话链路（R-01 §5.1）', () => {
  test('Q1 忙时的 followUp 带上文件：omp 收到的正文 = 原文 + @路径 (文件名)', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    f.calls.length = 0

    await f.session.submit(submit('看这个文件', 'followUp', { files: [{ path: 'C:\\a.txt', name: 'a.txt' }] }))

    expect(f.calls.find((call) => call.how === 'followUp')?.text).toBe('看这个文件\n@"C:\\a.txt" (a.txt)')
    await f.session.cancel()
  })

  test('Q1b 带文件的插话：按投递正文认领，画出来的是用户原文', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('看这个文件', 'steer', { files: [{ path: 'C:\\a.txt', name: 'a.txt' }] }))

    expect(f.steering).toEqual(['看这个文件\n@"C:\\a.txt" (a.txt)'])
    const item = f.session.queue().items.find((entry) => entry.text === '看这个文件')!
    expect(f.session.queue().items.find((entry) => entry.id === item.id)?.text).toBe('看这个文件')

    f.steering.splice(f.steering.indexOf('看这个文件\n@"C:\\a.txt" (a.txt)'), 1)
    f.syncQueue()
    f.messageStart({ role: 'user', content: '看这个文件\n@"C:\\a.txt" (a.txt)', timestamp: NOW + 1 })

    expect(textFrames(f.events).filter((frame) => frame.role === 'user' && frame.text === '看这个文件')).toHaveLength(1)
    expect(textFrames(f.events).some((frame) => frame.text.includes('@C:\\a.txt'))).toBe(false)
    const events = eventsOf(f.events)
    const named = events.flatMap((event) => (event.type === 'attachment.added' ? [event.attachment] : []))
    const claimed = new Map(
      events.flatMap((event) =>
        (event.type === 'item.started' || event.type === 'item.completed') &&
        event.frame.kind === 'text' &&
        event.frame.text === '看这个文件'
          ? [[event.frame.frameId, event.frame] as const]
          : [],
      ),
    )
    expect(named.map((attachment) => attachment.name)).toEqual(['a.txt'])
    expect([...claimed.values()].map((frame) => frame.kind === 'text' && frame.attachmentIds)).toEqual([
      named.map((attachment) => attachment.attachmentId),
    ])
    await f.session.cancel()
  })

  test('Q1c 空闲时开轮带文件：轮头挂上文件条目的号，条目带名字，轮头正文是原文', async () => {
    const f = await fixture()
    await f.session.submit(submit('看这个文件', 'turn', { files: [{ path: 'C:\\a.txt', name: 'a.txt' }] }))

    const events = eventsOf(f.events)
    const named = events.flatMap((event) => (event.type === 'attachment.added' ? [event.attachment] : []))
    const turn = events.find((event) => event.type === 'run.started')
    expect(named.map((attachment) => attachment.name)).toEqual(['a.txt'])
    expect(turn?.type === 'run.started' ? [turn.run.prompt, turn.run.attachmentIds] : undefined).toEqual([
      '看这个文件',
      named.map((attachment) => attachment.attachmentId),
    ])
    await f.session.cancel()
  })

  test('Q2 撤回中间那条：其余项原地不动，账本的 id 也不变', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('S1', 'steer'))
    await f.session.submit(submit('F1', 'followUp'))
    await f.session.submit(submit('F2', 'followUp'))

    const before = f.session.queue().items
    const target = before.find((item) => item.text === 'F1')!
    f.session.withdraw(target.id)

    expect(f.steering).toEqual(['S1'])
    expect(f.followUp).toEqual(['F2'])
    const after = f.session.queue().items
    expect(after.map((item) => item.text)).toEqual(['S1', 'F2'])
    for (const item of after) {
      expect(before.find((entry) => entry.id === item.id)?.text).toBe(item.text)
    }
    await f.session.cancel()
  })

  test('Q3 撤回最后一条 steer 时不动 followUp', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('S1', 'steer'))
    await f.session.submit(submit('F1', 'followUp'))

    const item = f.session.queue().items.find((entry) => entry.text === 'S1')!
    f.session.withdraw(item.id)

    expect(f.steering).toEqual([])
    expect(f.followUp).toEqual(['F1'])
    await f.session.cancel()
  })

  test('Q3b 队列项带回调用方的 ref，换层后号不变', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('带图的一句', 'steer', { ref: 'c-1' }))
    await f.session.submit(submit('没号的一句', 'followUp'))

    const item = f.session.queue().items.find((entry) => entry.text === '带图的一句')!
    expect(item.ref).toBe('c-1')
    expect('ref' in f.session.queue().items.find((entry) => entry.text === '没号的一句')!).toBe(false)

    await f.session.moveQueued(item.id, 'followUp')
    expect(f.session.queue().items.find((entry) => entry.text === '带图的一句')?.ref).toBe('c-1')
    await f.session.cancel()
  })

  test('Q4 带技能的 followUp 换到 steer：走 promptCustomMessage，streamingBehavior 是 steer', async () => {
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

  test('Q5 撤回再作为新一轮发出：同一句话只画一次', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('X', 'followUp'))
    const item = f.session.queue().items.find((entry) => entry.text === 'X')!
    f.session.withdraw(item.id)
    await f.session.cancel()

    await f.session.submit(submit('X'))
    f.messageStart({ role: 'user', content: 'X', timestamp: NOW + 2 })

    expect(textsOf(textFrames(f.events), 'X')).toBe(1)
    await f.session.cancel()
  })

  test('Q6 带技能的插话折进上下文后画出 user 帧', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('带技能的一句', 'steer', { skills: ['review'] }))
    const item = f.session.queue().items.find((entry) => entry.text === '带技能的一句')!
    expect(item.deliverAs).toBe('steer')

    f.steering.splice(f.steering.indexOf('带技能的一句'), 1)
    f.syncQueue()
    f.messageStart({ role: 'custom', customType: 'skill-prompt', attribution: 'user', content: '技能正文' })

    const frames = textFrames(f.events).filter((frame) => frame.text === '带技能的一句')
    expect(frames).toHaveLength(1)
    expect(frames[0]?.role).toBe('user')
    await f.session.cancel()
  })

  test('Q7 queue_update 与 message_start 的两种顺序都只画一次', async () => {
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

  test('Q8 撤回一条 omp 已经取走的项：抛 engine.queue_item_consumed，它仍然会上屏一次', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('已经取走', 'steer'))
    const item = f.session.queue().items.find((entry) => entry.text === '已经取走')!
    f.steering.splice(f.steering.indexOf('已经取走'), 1)

    let error: unknown
    try {
      f.session.withdraw(item.id)
    } catch (cause) {
      error = cause
    }
    expect(error).toBeInstanceOf(AppError)
    expect((error as AppError).code).toBe('engine.queue_item_consumed')

    f.messageStart({ role: 'user', content: '已经取走', timestamp: NOW + 1 })
    expect(textsOf(textFrames(f.events), '已经取走')).toBe(1)
    await f.session.cancel()
  })

  test('Q9 第一条投递慢时，顺序仍然按提交先后落账与落队', async () => {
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

  test('Q10 abort 之后再发同文的一句：只画一次', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('丢弃的一句', 'followUp'))
    await f.session.cancel()
    f.followUp.length = 0
    f.syncQueue()

    await f.session.submit(submit('丢弃的一句'))
    f.messageStart({ role: 'user', content: '丢弃的一句', timestamp: NOW + 3 })

    expect(textsOf(textFrames(f.events), '丢弃的一句')).toBe(1)
    await f.session.cancel()
  })

  test('R-08-1 带图的 turn：每张图只读一次（时间线与 prompt 共用同一份像素）', async () => {
    const f = await fixture()
    f.calls.length = 0
    await f.session.submit(
      submit('看这两张', 'turn', {
        images: [
          { path: 'C:\\a.png', mime: 'image/png' },
          { path: 'C:\\b.png', mime: 'image/jpeg' },
        ],
      }),
    )
    await Bun.sleep(10)

    expect(f.imageReads.count).toBe(2)
    const events = eventsOf(f.events)
    const upserts = events.flatMap((event) => (event.type === 'attachment.added' ? [event.attachment] : []))
    const turns = events.flatMap((event) => (event.type === 'run.started' ? [event.run] : []))
    expect(upserts).toHaveLength(2)
    expect(upserts.map((attachment) => attachment.source)).toEqual([
      { kind: 'blob', sha256: ABC_SHA },
      { kind: 'blob', sha256: ABC_SHA },
    ])
    expect(turns[0]?.attachmentIds).toEqual(upserts.map((attachment) => attachment.attachmentId))
    await f.session.cancel()
  })
  test('R-19-1 忙时带图的 followUp：认领后条目先到、人话帧挂号，队列快照不带像素', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('看这张图', 'followUp', { images: [{ path: 'C:\\a.png', mime: 'image/png' }] }))

    expect(f.imageReads.count).toBe(1)
    const queued = f.session.queue().items
    expect(queued).toHaveLength(1)
    expect(Object.keys(queued[0]!).sort()).toEqual(['createdAt', 'deliverAs', 'id', 'text'])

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

describe('排队项结局（R-20-1）', () => {
  const settled = (events: readonly EngineSessionEvent[]) =>
    events.flatMap((event) => (event.type === 'queueSettled' ? [[event.ref, event.outcome]] : []))

  test('omp 取走（queue_update 先到）→ delivered，且只报一次', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('第二句', 'followUp', { ref: 'c2' }))
    expect(settled(f.events)).toEqual([])

    f.followUp.length = 0
    f.syncQueue()
    f.messageStart({ role: 'user', content: '第二句', timestamp: NOW + 2 })

    expect(settled(f.events)).toEqual([['c2', 'delivered']])
    expect(textsOf(textFrames(f.events), '第二句')).toBe(1)
    await f.session.cancel()
  })

  test('message_start 先到（还在账本里就被认领）→ delivered', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('插一句', 'steer', { ref: 'c2' }))

    f.messageStart({ role: 'user', content: '插一句', timestamp: NOW + 2 })
    f.steering.length = 0
    f.syncQueue()

    expect(settled(f.events)).toEqual([['c2', 'delivered']])
    await f.session.cancel()
  })

  test('撤回 → withdrawn；换层不算撤回，送达时仍按原号报', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('撤掉的', 'followUp', { ref: 'c2' }))
    await f.session.submit(submit('换层的', 'followUp', { ref: 'c3' }))

    f.session.withdraw(f.session.queue().items.find((item) => item.text === '撤掉的')!.id)
    await f.session.moveQueued(f.session.queue().items.find((item) => item.text === '换层的')!.id, 'steer')
    expect(settled(f.events)).toEqual([['c2', 'withdrawn']])

    f.steering.length = 0
    f.syncQueue()
    expect(settled(f.events)).toEqual([
      ['c2', 'withdrawn'],
      ['c3', 'delivered'],
    ])
    await f.session.cancel()
  })

  test('撤回时 omp 已经取走 → delivered（并照旧报「撤不回来」）', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('来不及撤', 'followUp', { ref: 'c2' }))
    const item = f.session.queue().items.find((entry) => entry.text === '来不及撤')!
    f.followUp.length = 0

    expect(() => f.session.withdraw(item.id)).toThrow(AppError)
    expect(settled(f.events)).toEqual([['c2', 'delivered']])
    await f.session.cancel()
  })

  test('omp 丢弃（promptDropped）→ dropped，队列里也摘掉它', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('被丢的', 'followUp', { ref: 'c2' }))

    f.dropPrompt('被丢的')

    expect(settled(f.events)).toEqual([['c2', 'dropped']])
    expect(f.session.queue().items).toEqual([])
    expect(f.events.some((event) => event.type === 'promptDropped' && event.text === '被丢的')).toBe(true)
    await f.session.cancel()
  })

  test('没带 ref 的排队项不报结局', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('无号', 'followUp'))
    f.followUp.length = 0
    f.syncQueue()

    expect(settled(f.events)).toEqual([])
    await f.session.cancel()
  })
})

describe('纯图插话', () => {
  const settled = (events: readonly EngineSessionEvent[]) =>
    events.flatMap((event) => (event.type === 'queueSettled' ? [[event.ref, event.outcome]] : []))
  const IMAGE = { path: 'C:\\a.png', mime: 'image/png' }

  test('排着时再来一句：纯图那一项仍在队列里，不误报送达', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('', 'followUp', { images: [IMAGE], ref: 'c1' }))
    await f.session.submit(submit('后一句', 'followUp', { ref: 'c2' }))
    f.syncQueue()

    expect(f.followUp).toEqual([IMAGE_CHIP, '后一句'])
    expect(f.session.queue().items.map((item) => item.ref)).toEqual(['c1', 'c2'])
    expect(settled(f.events)).toEqual([])
    await f.session.cancel()
  })

  test('omp 取走后：画出一条挂着图的插话帧，且只报一次送达', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('', 'steer', { images: [IMAGE], ref: 'c1' }))
    const before = eventsOf(f.events).length

    f.steering.length = 0
    f.syncQueue()
    f.messageStart({
      role: 'user',
      content: [
        { type: 'text', text: '' },
        { type: 'image', data: 'QUJD', mimeType: 'image/png' },
      ],
      timestamp: NOW + 1,
    })

    const events = eventsOf(f.events).slice(before)
    const upserts = events.flatMap((event) => (event.type === 'attachment.added' ? [event.attachment] : []))
    const frames = new Map(
      events.flatMap((event) =>
        (event.type === 'item.started' || event.type === 'item.completed') &&
        event.frame.kind === 'text' &&
        event.frame.role === 'user'
          ? [[event.frame.frameId, event.frame] as const]
          : [],
      ),
    )
    expect(upserts.map((attachment) => attachment.source)).toEqual([{ kind: 'blob', sha256: ABC_SHA }])
    expect(frames.size).toBe(1)
    const frame = [...frames.values()][0]
    expect(frame?.kind === 'text' ? frame.attachmentIds : undefined).toEqual(
      upserts.map((attachment) => attachment.attachmentId),
    )
    expect(settled(f.events)).toEqual([['c1', 'delivered']])
    await f.session.cancel()
  })

  test('撤回纯图那一项：omp 队列里也摘掉，报 withdrawn', async () => {
    const f = await fixture()
    await f.session.submit(submit('打底'))
    await f.session.submit(submit('', 'followUp', { images: [IMAGE], ref: 'c1' }))
    const [item] = f.session.queue().items

    f.session.withdraw(item!.id)

    expect(f.followUp).toEqual([])
    expect(settled(f.events)).toEqual([['c1', 'withdrawn']])
    await f.session.cancel()
  })

  test('纯图开轮之后的纯图插话：不被本轮自己的 prompt 吞掉', async () => {
    const f = await fixture()
    await f.session.submit(submit('', 'turn', { images: [IMAGE] }))
    await Bun.sleep(10)
    const image = { type: 'image', data: 'QUJD', mimeType: 'image/png' }
    f.messageStart({ role: 'user', content: [{ type: 'text', text: '' }, image], timestamp: NOW + 1 })
    await f.session.submit(submit('', 'steer', { images: [IMAGE], ref: 'c1' }))
    const before = eventsOf(f.events).length

    f.steering.length = 0
    f.syncQueue()
    f.messageStart({ role: 'user', content: [{ type: 'text', text: '' }, image], timestamp: NOW + 2 })

    const events = eventsOf(f.events).slice(before)
    const frames = new Set(
      events.flatMap((event) =>
        (event.type === 'item.started' || event.type === 'item.completed') &&
        event.frame.kind === 'text' &&
        event.frame.role === 'user'
          ? [event.frame.frameId]
          : [],
      ),
    )
    expect(frames.size).toBe(1)
    await f.session.cancel()
  })
})
