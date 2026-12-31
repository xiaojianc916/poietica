import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { AppError, type Disposable, SystemErrorCode } from '@poietica/foundation'
import {
  type AgentEngine,
  EngineErrorCode,
  type EngineSession,
  type EngineSessionEvent,
  type EngineToolSpec,
  type Interaction,
  latestSideTurn,
  type ModelRef,
  type SideTopic,
} from '@poietica/runtime/contract'
import {
  EMPTY_THREAD_STATE,
  reduceAll,
  snapshotOf,
  type ThreadState,
  type TranscriptFrame,
  type TranscriptPage,
} from '@poietica/runtime/model'
import { z } from 'zod'
import type { ScenarioStep } from './scenario'

export interface ConformanceTarget {
  readonly openedCount?: () => number
  readonly draftAliasOf?: (model: ModelRef | null) => string | null
  readonly engine: AgentEngine
  script(turns: readonly (readonly ScenarioStep[])[]): void
  readonly cwd: string
  dispose(): Promise<void>
}

interface Recorded {
  readonly events: EngineSessionEvent[]
  waitFor(predicate: (events: readonly EngineSessionEvent[]) => boolean, message?: string): Promise<void>
  readonly subscription: Disposable
}

function recorder(session: EngineSession): Recorded {
  const events: EngineSessionEvent[] = []
  const subscription = session.subscribe((event) => events.push(event))
  return {
    events,
    subscription,
    async waitFor(predicate, message = '等待事件超时') {
      const deadline = Date.now() + 3_000
      while (Date.now() < deadline) {
        if (predicate(events)) return
        await Bun.sleep(5)
      }
      throw new Error(`${message}：已收到 ${events.map(describeEvent).join(', ')}`)
    },
  }
}

function interactionIds(events: readonly EngineSessionEvent[]): string[] {
  return events
    .filter(
      (e): e is Extract<EngineSessionEvent, { type: 'interactionRequested' }> => e.type === 'interactionRequested',
    )
    .map((e) => e.interaction.id)
}

function pendingInteractionId(events: readonly EngineSessionEvent[], answered: ReadonlySet<string>): string | null {
  return interactionIds(events).find((id) => !answered.has(id)) ?? null
}

function describeEvent(event: EngineSessionEvent): string {
  return event.type === 'state' ? `state:${event.state}` : event.type
}

function shape(events: readonly EngineSessionEvent[]): string[] {
  return events.map(describeEvent)
}

function timelineState(events: readonly EngineSessionEvent[]): ThreadState {
  let state = EMPTY_THREAD_STATE
  for (const event of events) if (event.type === 'timeline') state = reduceAll(state, event.events)
  return state
}

function timelinePage(events: readonly EngineSessionEvent[]): TranscriptPage {
  return snapshotOf(timelineState(events))
}

function allText(page: TranscriptPage): string {
  return page.items
    .flatMap((item) =>
      item.kind === 'turn' ? [item.prompt ?? '', ...item.steps.flatMap((step) => step.frames.map(frameText))] : [],
    )
    .filter((part) => part !== '')
    .join('\n')
}

function frameText(frame: TranscriptFrame): string {
  if (frame.kind === 'text' || frame.kind === 'thinking') return frame.text
  return frame.kind === 'tool' ? toolTextOf(frame.output) : ''
}

function toolTextOf(output: unknown): string {
  const content = (output as { readonly content?: unknown } | null)?.content ?? output
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as readonly { readonly type?: unknown; readonly text?: unknown }[])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join('\n')
}

function lastSideTopic(events: readonly EngineSessionEvent[], topicId: string): SideTopic | undefined {
  let found: SideTopic | undefined
  for (const event of events) if (event.type === 'sideTopic' && event.topic.id === topicId) found = event.topic
  return found
}

function sideSettled(events: readonly EngineSessionEvent[], topicId: string, turns = 1): boolean {
  const topic = lastSideTopic(events, topicId)
  return topic !== undefined && topic.turns.length === turns && latestSideTurn(topic).status !== 'running'
}

function splicedAnswer(events: readonly EngineSessionEvent[], topicId: string, turn: number): string {
  let answer = ''
  for (const event of events) {
    if (event.type !== 'sideDelta' || event.topicId !== topicId || event.turn !== turn) continue
    expect(event.offset).toBe(answer.length)
    answer += event.delta
  }
  return answer
}

function turnCount(page: TranscriptPage): number {
  return page.items.filter((item) => item.kind === 'turn').length
}

export function runEngineConformance(name: string, make: () => Promise<ConformanceTarget>): void {
  describe(`引擎一致性：${name}`, () => {
    let target: ConformanceTarget
    let echo: { calls: unknown[] }
    let writeCalls: { count: number }
    let answered: Set<string>

    beforeEach(async () => {
      target = await make()
      echo = { calls: [] }
      writeCalls = { count: 0 }
      answered = new Set<string>()
      target.engine.registerTool(echoTool(echo))
      target.engine.registerTool(writeTool(writeCalls))
      target.engine.freezeTools()
    })

    afterEach(async () => {
      await target.dispose()
    })

    const openNew = async (posture: 'ask' | 'full-access' = 'ask') =>
      await target.engine.openSession({
        key: 'conformance',
        cwd: target.cwd,
        sessionFile: null,
        posture,
        model: null,
        thinking: null,
      })

    test('C-OPEN-NEW', async () => {
      const session = await openNew()
      expect(session.sessionId.length).toBeGreaterThan(0)
      expect(session.state()).toBe('idle')
      expect(session.queue().items).toEqual([])
      expect(session.interactions()).toEqual([])
    })

    test('C-SUBMIT-TURN', async () => {
      const session = await openNew()
      const record = recorder(session)
      await session.submit(submit('hello'))
      await record.waitFor((events) => shape(events).includes('state:idle'), '这一轮没有结束')
      const states = record.events.filter((e) => e.type === 'state').map(describeEvent)
      expect(states[0]).toBe('state:running')
      expect(states[states.length - 1]).toBe('state:idle')
      expect(shape(record.events)).toContain('timeline')
      const page = timelinePage(record.events)
      expect(turnCount(page)).toBe(1)
      expect(allText(page)).toContain('hello')
      expect(allText(page)).toContain('ok')
      record.subscription.dispose()
    })

    test('C-SUBMIT-RETURNS-EARLY', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'interaction', interaction: { kind: 'confirm', title: '停一下', message: '继续？' } }]])
      const entered = Date.now()
      await session.submit(submit('first'))
      expect(Date.now() - entered).toBeLessThan(2_000)
      expect(session.state()).not.toBe('idle')
      await record.waitFor((events) => events.some((e) => e.type === 'interactionRequested'), '没有等到交互')
      await session.cancel()
      record.subscription.dispose()
    })

    test('C-CANCEL', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([
        [
          { kind: 'tool', name: 'write_test', args: { text: 'x' }, result: '' },
          { kind: 'interaction', interaction: { kind: 'confirm', title: '停一下', message: '继续？' } },
        ],
      ])
      await session.submit(submit('go'))
      await record.waitFor((events) => events.some((e) => e.type === 'interactionRequested'), '没有等到交互')
      await session.cancel()
      await record.waitFor((events) => shape(events).includes('state:idle'), '取消后没有回到 idle')
      expect(session.interactions()).toEqual([])
      expect(shape(record.events)).toContain('interactionResolved')
      record.subscription.dispose()
    })

    test('C-INTERACTION', async () => {
      const session = await openNew('ask')
      const record = recorder(session)
      target.script([[{ kind: 'tool', name: 'write_test', args: { text: 'x' }, result: 'done' }]])
      await session.submit(submit('go'))
      await record.waitFor((events) => events.some((e) => e.type === 'interactionRequested'), '没有得到审批请求')
      const requested = record.events.find((e) => e.type === 'interactionRequested')
      expect(requested?.type).toBe('interactionRequested')
      const interaction = (requested as Extract<EngineSessionEvent, { type: 'interactionRequested' }>).interaction
      expect(interaction.kind).toBe('approval')
      await record.waitFor((events) => shape(events).includes('state:awaiting'), '没有进入 awaiting')
      await session.respond(interaction.id, { kind: 'approval', decision: 'approve', scope: 'once', feedback: null })
      await record.waitFor((events) => shape(events).includes('state:idle'), '答复后没有结束')
      expect(shape(record.events)).toContain('interactionResolved')
      expect(writeCalls.count).toBe(1)
      record.subscription.dispose()
    })

    test('C-INTERACTION-EXPIRED', async () => {
      const session = await openNew()
      const error = await session.respond('does-not-exist', { kind: 'dismiss' }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe(EngineErrorCode.interactionExpired)
    })

    test('C-QUEUE', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'interaction', interaction: { kind: 'confirm', title: '停一下', message: '继续？' } }]])
      await session.submit(submit('first'))
      await record.waitFor((events) => events.some((e) => e.type === 'interactionRequested'), '没有等到交互')
      await session.submit(submit('later', 'followUp'))
      await record.waitFor(
        (events) => events.some((e) => e.type === 'queue' && e.queue.items.some((i) => i.text === 'later')),
        '队列里没有 later',
      )
      const item = session.queue().items.find((i) => i.text === 'later')
      expect(item).toBeDefined()
      await session.withdraw(item!.id)
      await record.waitFor(
        (events) =>
          events.filter((e) => e.type === 'queue').length >= 2 &&
          events.filter((e) => e.type === 'queue').at(-1)!.queue.items.length === 0,
        '撤回后队列没有变空',
      )
      await session.cancel()
      record.subscription.dispose()
    })

    test('C-QUEUE-MOVE', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'interaction', interaction: { kind: 'confirm', title: '停一下', message: '继续？' } }]])
      await session.submit(submit('first'))
      await record.waitFor((events) => events.some((e) => e.type === 'interactionRequested'), '没有等到交互')

      await session.submit(submit('one', 'followUp'))
      await session.submit(submit('two', 'followUp'))
      await record.waitFor(
        (events) => events.some((e) => e.type === 'queue' && e.queue.items.length === 2),
        '两条排队项没进队列',
      )
      const before = session.queue().items
      const moving = before.find((i) => i.text === 'one')!
      expect(moving.deliverAs).toBe('followUp')

      await session.moveQueued(moving.id, 'steer')

      const after = session.queue().items
      expect(after).toHaveLength(2)
      const moved = after.find((i) => i.text === 'one')!
      expect(moved.deliverAs).toBe('steer')
      expect(moved.id).not.toBe(moving.id)
      expect(after.find((i) => i.text === 'two')).toEqual(before.find((i) => i.text === 'two'))
      await session.cancel()
      record.subscription.dispose()
    })

    test('C-QUEUE-WITHDRAW-MISSING', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'interaction', interaction: { kind: 'confirm', title: '停一下', message: '继续？' } }]])
      await session.submit(submit('first'))
      await record.waitFor((events) => events.some((e) => e.type === 'interactionRequested'), '没有等到交互')
      await session.submit(submit('later', 'followUp'))
      await record.waitFor(
        (events) => events.some((e) => e.type === 'queue' && e.queue.items.length === 1),
        '队列里没有 later',
      )

      const error = await session.withdraw('does-not-exist').catch((e: unknown) => e)
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('kernel.not_found')
      expect(session.queue().items).toHaveLength(1)
      await session.cancel()
      record.subscription.dispose()
    })

    test('C-GOAL-LIFECYCLE', async () => {
      const session = await openNew()
      const snapshot = () => session.controls().goalSnapshot ?? null

      await session.setGoal('把测试迁完')
      expect(snapshot()).toMatchObject({ objective: '把测试迁完', status: 'active' })

      await session.pauseGoal()
      expect(snapshot()?.status).toBe('paused')
      await session.pauseGoal()
      expect(snapshot()?.status).toBe('paused')

      await session.setGoal('把测试迁完并补文档')
      expect(snapshot()).toMatchObject({ objective: '把测试迁完并补文档', status: 'paused' })

      await session.resumeGoal()
      expect(snapshot()?.status).toBe('active')
      await session.resumeGoal()
      expect(snapshot()?.status).toBe('active')

      await session.setGoal(null)
      expect(snapshot()).toBeNull()
      expect(session.controls().goal).toBeNull()

      const error = await session.pauseGoal().then(
        () => undefined,
        (e: unknown) => e,
      )
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('kernel.not_found')
    })

    test('C-POSTURE-ISOLATION', async () => {
      const [a, b] = await Promise.all([openNew('ask'), openNew('full-access')])
      const ra = recorder(a)
      const rb = recorder(b)
      const askTurn = [[{ kind: 'tool', name: 'write_test', args: { text: 'a' }, result: 'ok' }]] as const
      const idleCount = (events: readonly EngineSessionEvent[]): number =>
        events.filter((e) => e.type === 'state' && e.state === 'idle').length
      for (let i = 0; i < 2; i++) {
        target.script([...askTurn])
        await a.submit(submit(`a${i}`))
        await ra.waitFor((events) => pendingInteractionId(events, answered) !== null, `A 第 ${i} 轮没有出审批`)
        const pendingId = pendingInteractionId(ra.events, answered)!
        answered.add(pendingId)
        a.respond(pendingId, { kind: 'approval', decision: 'approve', scope: 'once', feedback: null })
        await ra.waitFor((events) => idleCount(events) >= i + 1, `A 第 ${i} 轮没有结束`)

        target.script([...askTurn])
        await b.submit(submit(`b${i}`))
        await rb.waitFor((events) => idleCount(events) >= i + 1, `B 第 ${i} 轮没有结束`)
      }
      const aApprovals = ra.events.filter((e) => e.type === 'interactionRequested').length
      const bApprovals = rb.events.filter((e) => e.type === 'interactionRequested').length
      expect(aApprovals).toBe(2)
      expect(bApprovals).toBe(0)
      ra.subscription.dispose()
      rb.subscription.dispose()
    })

    test('C-TOOLS-FROZEN', async () => {
      const error = (() => {
        try {
          target.engine.registerTool(echoTool({ calls: [] }))
        } catch (e) {
          return e
        }
        return undefined
      })()
      expect((error as AppError).code).toBe(EngineErrorCode.toolsFrozen)
      const session = await openNew()
      expect(session.state()).toBe('idle')
    })

    test('C-DYNAMIC-TOOL', async () => {
      const late: { calls: unknown[] } = { calls: [] }
      const spec: EngineToolSpec<z.ZodObject<{ text: z.ZodString }>> = {
        name: 'late_test',
        label: '后注册工具',
        description: 'A tool registered after the tool table was frozen.',
        parameters: z.object({ text: z.string() }),
        approval: 'read',
        async execute(params) {
          late.calls.push({ text: params.text })
          return { text: `late:${params.text}` }
        },
      }
      const disposable = target.engine.registerDynamicTool(spec)
      target.script([[{ kind: 'tool', name: 'late_test', args: { text: 'late' }, result: 'ok' }]])
      const session = await openNew()
      const record = recorder(session)
      await session.submit(submit('go'))
      await record.waitFor((events) => shape(events).includes('state:idle'), '这一轮没有结束')
      expect(late.calls).toEqual([{ text: 'late' }])
      disposable.dispose()
      record.subscription.dispose()
    })

    test('C-CUSTOM-PROVIDER-CONFIGURED', async () => {
      const before = await target.engine.models.providers()
      await target.engine.models.upsertCustomProvider({
        id: 'conformance-mine',
        name: 'Mine',
        api: 'openai-completions',
        baseUrl: 'https://mine.test/v1',
        models: [{ id: 'm1', name: 'M1', contextWindow: null, reasoning: false, vision: false }],
      })
      const after = await target.engine.models.providers()
      expect(after.find((p) => p.id === 'conformance-mine')).toMatchObject({
        custom: true,
        configured: true,
        api: 'openai-completions',
        baseUrl: 'https://mine.test/v1',
      })
      expect(before.some((p) => p.id === 'conformance-mine')).toBe(false)
      await target.engine.models.removeCustomProvider('conformance-mine')
      expect((await target.engine.models.providers()).some((p) => p.id === 'conformance-mine')).toBe(false)
    })

    test('C-MCP-CATALOG-EMPTY', async () => {
      expect(await target.engine.mcp.catalog('')).toEqual([])
      expect(await target.engine.mcp.catalog('   ')).toEqual([])
      expect(await target.engine.mcp.catalog('\n\t ')).toEqual([])
    })

    test('C-CUSTOM-TOOL', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'tool', name: 'echo_test', args: { text: 'x' }, result: 'ignored' }]])
      await session.submit(submit('go'))
      await record.waitFor((events) => shape(events).includes('state:idle'), '这一轮没有结束')
      expect(echo.calls).toEqual([{ text: 'x' }])
      expect(allText(timelinePage(record.events))).toContain('echo:x')
      record.subscription.dispose()
    })

    test('C-COMMANDS', async () => {
      const session = await openNew()
      const commands = await session.commands()
      const names = commands.map((command) => command.name)
      expect(names).toContain('compact')
      expect(new Set(names).size).toBe(names.length)
      expect(commands.find((command) => command.name === 'compact')?.source).toBe('builtin')
      expect(names).not.toContain('move')
      await expect(session.runCommand('/move /tmp')).rejects.toMatchObject({ code: EngineErrorCode.commandUnknown })
      await expect(session.runCommand('/session delete')).rejects.toMatchObject({
        code: EngineErrorCode.commandUnknown,
      })
      const record = recorder(session)
      await session.runCommand('/session')
      await record.waitFor((events) => shape(events).includes('state:idle'), '命令没有收口')
      const output = record.events.flatMap((event) => (event.type === 'commandOutput' ? [event.text] : []))
      expect(output.join('\n').length).toBeGreaterThan(0)
      expect(record.events.some((event) => event.type === 'timelineReset')).toBe(true)
      expect(record.events.some((event) => event.type === 'contextUsage')).toBe(true)
      await expect(session.runCommand('/definitely-not-a-command')).rejects.toMatchObject({
        code: EngineErrorCode.commandUnknown,
      })
      expect(session.state()).toBe('idle')
      record.subscription.dispose()
    })

    test('C-PAGE', async () => {
      const session = await openNew()
      const record = recorder(session)
      for (let i = 0; i < 3; i++) {
        target.script([[{ kind: 'text', text: `reply${i}` }]])
        await session.submit(submit(`m${i}`))
        await record.waitFor(
          (events) => events.filter((e) => e.type === 'state' && e.state === 'idle').length >= i + 1,
          `第 ${i} 轮没有结束`,
        )
      }
      const first = await session.page('main', null)
      expect(turnCount(first)).toBe(3)
      const second = await session.page('main', 't2')
      expect(turnCount(second)).toBe(1)
      record.subscription.dispose()
    })

    test('C-SUBAGENT-UNKNOWN', async () => {
      const session = await openNew()
      expect(await session.cancelSubagent('Nobody')).toBe(false)
      expect(await session.cancelBackgroundTask('job:nobody')).toBe(false)
      expect(await session.cancelBackgroundTask('Nobody')).toBe(false)
      const page = await session.page('Nobody', null)
      expect(turnCount(page)).toBe(0)
      expect(page.hasMoreOlder).toBe(false)
      const refused = await session.steerSubagent('Nobody', '换个思路').catch((error: unknown) => error)
      expect(refused).toBeInstanceOf(AppError)
      expect((refused as AppError).code).toBe(EngineErrorCode.subagentNotRunning)
      const empty = await session.steerSubagent('Nobody', '   ').catch((error: unknown) => error)
      expect((empty as AppError).code).toBe(SystemErrorCode.invalidParams)
    })

    test('C-DRAFT-CONTROLS', async () => {
      const openedBefore = target.openedCount?.() ?? null

      const draft = await target.engine.draftControls({})
      if (openedBefore !== null) expect(target.openedCount?.()).toBe(openedBefore)
      expect(draft.posture).toBe('auto-edit')
      expect(draft.planMode).toBe(false)
      expect(draft.goal).toBeNull()
      expect(draft.context).toBeNull()
      expect(typeof draft.available.plan).toBe('boolean')
      expect(typeof draft.available.goal).toBe('boolean')

      const first = draft.model.choices[0]
      const alias = first === undefined ? null : (target.draftAliasOf?.(first.ref) ?? null)
      if (first !== undefined) {
        const echoed = await target.engine.draftControls({ model: first.ref, posture: 'full-access' })
        if (target.draftAliasOf !== undefined) expect(target.draftAliasOf(echoed.model.current)).toBe(alias)
        expect(echoed.posture).toBe('full-access')
      }

      const withThinking = await target.engine.draftControls({ thinking: 'low' })
      expect(withThinking.thinking.current).toBe('low')
    })

    test('C-DEFAULT-SELECTION', async () => {
      const ref = (await target.engine.draftControls({})).model.choices[0]?.ref ?? { provider: 'conformance', id: 'm1' }
      const counts = { change: 0, defaults: 0 }
      const subs = [
        target.engine.models.onDidChange(() => {
          counts.change += 1
        }),
        target.engine.models.onDidChangeDefaults(() => {
          counts.defaults += 1
        }),
      ]
      try {
        await target.engine.models.setDefaultModel(ref, 'low')
        expect(counts.defaults).toBeGreaterThan(0)
        expect(counts.change).toBe(0)
        expect(await target.engine.models.defaultSelection()).toEqual({ model: ref, thinking: 'low' })
        expect(await target.engine.models.defaultModel()).toEqual(ref)

        const draft = await target.engine.draftControls({})
        expect(draft.model.current).toEqual(ref)
        expect(draft.thinking.current).toBe('low')

        await target.engine.models.setDefaultModel(ref)
        expect((await target.engine.models.defaultSelection()).thinking).toBe('low')
        await target.engine.models.setDefaultModel(ref, null)
        expect((await target.engine.models.defaultSelection()).thinking).toBeNull()
        expect(counts.change).toBe(0)
      } finally {
        for (const sub of subs) sub.dispose()
      }
    })

    test('C-REOPEN', async () => {
      const first = await openNew()
      const record = recorder(first)
      for (let i = 0; i < 2; i++) {
        target.script([[{ kind: 'text', text: `reply${i}` }]])
        await first.submit(submit(`keep${i}`))
        await record.waitFor(
          (events) => events.filter((e) => e.type === 'state' && e.state === 'idle').length >= i + 1,
          `第 ${i} 轮没有结束`,
        )
      }
      const file = first.sessionFile
      const before = await first.page('main', null)
      record.subscription.dispose()
      await first.dispose()
      const reopened = await target.engine.openSession({
        key: 'conformance',
        cwd: target.cwd,
        sessionFile: file,
        posture: 'ask',
        model: null,
        thinking: null,
      })
      const after = await reopened.page('main', null)
      expect(turnCount(after)).toBe(turnCount(before))
      expect(allText(after)).toContain('keep0')
      await reopened.dispose()
    })

    test('C-READ-PAGE', async () => {
      const first = await openNew()
      const record = recorder(first)
      for (let i = 0; i < 3; i++) {
        target.script([
          i === 1
            ? [
                { kind: 'tool', name: 'echo_test', args: { text: 'x' }, result: 'ignored' },
                { kind: 'text', text: `reply${i}` },
              ]
            : [{ kind: 'text', text: `reply${i}` }],
        ])
        await first.submit(submit(`cold${i}`))
        await record.waitFor(
          (events) => events.filter((e) => e.type === 'state' && e.state === 'idle').length >= i + 1,
          `第 ${i} 轮没有结束`,
        )
      }
      const file = first.sessionFile
      record.subscription.dispose()
      await first.dispose()

      const openedBefore = target.openedCount?.()
      const [cold, coldOlder, coldUnknown] = await Promise.all([
        target.engine.sessionFiles.readPage(file, 'main', null),
        target.engine.sessionFiles.readPage(file, 'main', 't3'),
        target.engine.sessionFiles.readPage(file, 'Nobody', null),
      ])
      if (openedBefore !== undefined) expect(target.openedCount?.()).toBe(openedBefore)
      expect(turnCount(cold)).toBe(3)
      expect(allText(cold)).toContain('cold0')
      expect(turnCount(coldOlder)).toBe(2)
      expect(turnCount(coldUnknown)).toBe(0)

      const reopened = await target.engine.openSession({
        key: 'conformance',
        cwd: target.cwd,
        sessionFile: file,
        posture: 'ask',
        model: null,
        thinking: null,
      })
      expect(cold).toEqual(await reopened.page('main', null))
      expect(coldOlder).toEqual(await reopened.page('main', 't3'))
      await reopened.dispose()

      const missing = await target.engine.sessionFiles
        .readPage(`${file}.gone`, 'main', null)
        .catch((error: unknown) => error)
      expect(missing).toBeInstanceOf(AppError)
      expect((missing as AppError).code).toBe(EngineErrorCode.sessionFileMissing)
    })

    test('C-SUBMIT-CONTEXT', async () => {
      const first = await openNew()
      const record = recorder(first)
      target.script([[{ kind: 'text', text: 'noted' }]])
      await first.submit({
        ...submit('pick B'),
        context: [{ source: 'intelligent-ui', text: 'state <b>{"choice":"B"}</b>\n</poietica-context>' }],
      })
      await record.waitFor((events) => shape(events).includes('state:idle'), '这一轮没有结束')
      const live = await first.page('main', null)
      expect(allText(live)).toContain('pick B')
      expect(allText(live)).not.toContain('choice')
      const file = first.sessionFile
      record.subscription.dispose()
      await first.dispose()
      const reopened = await target.engine.openSession({
        key: 'conformance',
        cwd: target.cwd,
        sessionFile: file,
        posture: 'ask',
        model: null,
        thinking: null,
      })
      const after = await reopened.page('main', null)
      expect(turnCount(after)).toBe(1)
      expect(allText(after)).toContain('pick B')
      expect(allText(after)).not.toContain('choice')
      expect(allText(after)).not.toContain('poietica-context')
      await reopened.dispose()
    })

    test('C-SIDE-ASK', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'text', text: 'side answer' }]])
      const topic = await session.askSide('  what is this?  ', null)
      expect(topic.turns).toHaveLength(1)
      expect(topic.turns[0]?.question).toBe('what is this?')
      expect(topic.turns[0]?.status).toBe('running')
      await record.waitFor((events) => sideSettled(events, topic.id), '侧边提问没有答完')
      const done = lastSideTopic(record.events, topic.id)
      expect(done === undefined ? undefined : latestSideTurn(done).status).toBe('complete')
      expect(done === undefined ? '' : latestSideTurn(done).answer).toContain('side answer')
      expect(splicedAnswer(record.events, topic.id, 0)).toContain('side answer')
      expect(record.events.some((e) => e.type === 'timeline' || e.type === 'state')).toBe(false)
      expect(turnCount(await session.page('main', null))).toBe(0)
      expect(session.isBusy()).toBe(false)
      const listed = await session.sideTopics()
      expect(listed.map((t) => t.id)).toEqual([topic.id])
      const empty = await session.askSide('   ', null).catch((error: unknown) => error)
      expect((empty as AppError).code).toBe(SystemErrorCode.invalidParams)
      record.subscription.dispose()
    })

    test('C-SIDE-BUSY', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'text', text: 'one' }]])
      const first = session.askSide('first', null)
      const second = await session.askSide('second', null).catch((error: unknown) => error)
      expect(second).toBeInstanceOf(AppError)
      expect((second as AppError).code).toBe(EngineErrorCode.sideBusy)
      const topic = await first
      expect(session.isBusy()).toBe(true)
      await record.waitFor((events) => sideSettled(events, topic.id), '第一问没有答完')
      expect((await session.sideTopics()).length).toBe(1)
      record.subscription.dispose()
    })

    test('C-SIDE-UNKNOWN-TOPIC', async () => {
      const session = await openNew()
      const refused = await session.askSide('follow', 'no-such-topic').catch((error: unknown) => error)
      expect(refused).toBeInstanceOf(AppError)
      expect((refused as AppError).code).toBe(EngineErrorCode.sideTopicUnknown)
      expect(await session.cancelSide(null)).toBe(false)
      expect(await session.cancelSide('no-such-topic')).toBe(false)
      expect(await session.sideTopics()).toEqual([])
    })

    test('C-SIDE-CANCEL', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'text', text: 'never mind' }]])
      const topic = await session.askSide('stop me', null)
      expect(await session.cancelSide('another-topic')).toBe(false)
      expect(await session.cancelSide(topic.id)).toBe(true)
      await record.waitFor((events) => sideSettled(events, topic.id), '停止后没有收口')
      const stopped = lastSideTopic(record.events, topic.id)
      expect(stopped === undefined ? undefined : latestSideTurn(stopped).status).toBe('cancelled')
      expect(session.isBusy()).toBe(false)
      expect(await session.cancelSide(null)).toBe(false)
      target.script([[{ kind: 'text', text: 'again' }]])
      const next = await session.askSide('again?', null)
      await record.waitFor((events) => sideSettled(events, next.id), '再问没有答完')
      record.subscription.dispose()
    })

    test('C-SIDE-FOLLOWUP', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'text', text: 'first answer' }]])
      const topic = await session.askSide('first question', null)
      await record.waitFor((events) => sideSettled(events, topic.id), '第一问没有答完')
      target.script([[{ kind: 'text', text: 'second answer' }]])
      const followed = await session.askSide('second question', topic.id)
      expect(followed.id).toBe(topic.id)
      expect(followed.turns).toHaveLength(2)
      await record.waitFor((events) => sideSettled(events, topic.id, 2), '追问没有答完')
      expect(splicedAnswer(record.events, topic.id, 1)).toContain('second answer')
      const [listed] = await session.sideTopics()
      expect(listed?.turns.map((turn) => turn.question)).toEqual(['first question', 'second question'])
      expect(listed?.turns.map((turn) => turn.status)).toEqual(['complete', 'complete'])
      record.subscription.dispose()
    })

    test('C-SIDE-REOPEN', async () => {
      const first = await openNew()
      const record = recorder(first)
      target.script([[{ kind: 'text', text: 'kept' }]])
      const topic = await first.askSide('remember me', null)
      await record.waitFor((events) => sideSettled(events, topic.id), '侧边提问没有答完')
      const file = first.sessionFile
      record.subscription.dispose()
      await first.dispose()
      const reopened = await target.engine.openSession({
        key: 'conformance',
        cwd: target.cwd,
        sessionFile: file,
        posture: 'ask',
        model: null,
        thinking: null,
      })
      const listed = await reopened.sideTopics()
      expect(listed.map((t) => t.id)).toEqual([topic.id])
      expect(listed[0] === undefined ? undefined : latestSideTurn(listed[0]).answer).toContain('kept')
      expect(turnCount(await reopened.page('main', null))).toBe(0)
      await reopened.dispose()
    })

    test('C-SIDE-READ', async () => {
      const first = await openNew()
      const record = recorder(first)
      target.script([[{ kind: 'text', text: 'one' }], [{ kind: 'text', text: 'two' }]])
      const a = await first.askSide('first topic', null)
      await record.waitFor((events) => sideSettled(events, a.id), '第一个侧边提问没有答完')
      const b = await first.askSide('second topic', null)
      await record.waitFor((events) => sideSettled(events, b.id), '第二个侧边提问没有答完')
      const file = first.sessionFile
      record.subscription.dispose()
      await first.dispose()

      const openedBefore = target.openedCount?.()
      const cold = await target.engine.sessionFiles.sideTopics(file)
      if (openedBefore !== undefined) expect(target.openedCount?.()).toBe(openedBefore)
      expect([...cold.map((topic) => topic.id)].sort()).toEqual([a.id, b.id].sort())
      expect(await target.engine.sessionFiles.sideTopics(`${file}.gone`)).toEqual([])

      const reopened = await target.engine.openSession({
        key: 'conformance',
        cwd: target.cwd,
        sessionFile: file,
        posture: 'ask',
        model: null,
        thinking: null,
      })
      expect(cold).toEqual(await reopened.sideTopics())
      await reopened.dispose()
    })

    test('C-COMMAND-CATALOG', async () => {
      const openedBefore = target.openedCount?.()
      const entry = (await target.engine.commandCatalog(target.cwd)).map((command) => command.name)
      const cold = (await target.engine.commandCatalog(target.cwd, { history: true })).map((command) => command.name)
      if (openedBefore !== undefined) expect(target.openedCount?.()).toBe(openedBefore)
      expect(entry).not.toContain('compact')
      expect(cold).toContain('compact')
      expect(new Set(cold).size).toBe(cold.length)
      const session = await openNew()
      const live = new Set((await session.commands()).map((command) => command.name))
      expect(cold.filter((name) => !live.has(name))).toEqual([])
      await session.dispose()
    })

    test('C-DISPOSE', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'text', text: 'later' }]])
      await session.dispose()
      const seen = record.events.length
      await Bun.sleep(100)
      expect(record.events.length).toBe(seen)
      record.subscription.dispose()
    })
  })
}

function submit(text: string, deliverAs: 'turn' | 'steer' | 'followUp' = 'turn') {
  return { text, images: [], files: [], skills: [], deliverAs } as const
}

function echoTool(record: { calls: unknown[] }): EngineToolSpec<z.ZodObject<{ text: z.ZodString }>> {
  return {
    name: 'echo_test',
    label: '回显测试',
    description: 'Echo the given text back.',
    parameters: z.object({ text: z.string() }),
    approval: 'read',
    async execute(params) {
      record.calls.push({ text: params.text })
      return { text: `echo:${params.text}` }
    },
  }
}

function writeTool(record: { count: number }): EngineToolSpec<z.ZodObject<{ text: z.ZodString }>> {
  return {
    name: 'write_test',
    label: '写入测试',
    description: 'Pretend to write a file.',
    parameters: z.object({ text: z.string() }),
    approval: 'write',
    async execute(params) {
      record.count++
      return { text: `wrote:${params.text}` }
    },
  }
}

export type { Interaction }
