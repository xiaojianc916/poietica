import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  EMPTY_THREAD_STATE,
  reduceAll,
  snapshotOf,
  type ThreadState,
  type TranscriptFrame,
  type TranscriptPage,
} from '@poietica/agent-model'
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
} from '@poietica/runtime-protocol'
import { z } from 'zod'
import type { ScenarioStep } from './scenario'

export interface ConformanceTarget {
  /**
   * 「到现在为止开过几个会话」—— 只读性的判据（C-DRAFT-CONTROLS 要证明 draftControls 一条都不开）。
   * **可选**：`AgentEngine` 本身没有这一格，只有测试替身（FakeEngine 的 `opened`）拿得出来；缺席时那一条断言跳过。
   */
  readonly openedCount?: () => number
  /**
   * 模型引用 → 草稿表里 current 的那个写法（provider/id）。同样可选：别名拼法是**测试侧**的事，
   * 不是引擎接口的一部分。
   */
  readonly draftAliasOf?: (model: ModelRef | null) => string | null
  readonly engine: AgentEngine
  /** 设定接下来几轮的回复；每次调用覆盖之前的设定 */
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

/** state 带上状态名，便于断言顺序。 */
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
  // 开轮那句人话两种引擎都只放在 turn.prompt；插话才是一条带 origin 的用户帧
  return page.items
    .flatMap((item) =>
      item.kind === 'turn' ? [item.prompt ?? '', ...item.steps.flatMap((step) => step.frames.map(frameText))] : [],
    )
    .filter((part) => part !== '')
    .join('\n')
}

function frameText(frame: TranscriptFrame): string {
  if (frame.kind === 'text' || frame.kind === 'thinking') return frame.text
  // 工具产出按 UI 的读法取文本：omp 给的是 { content, details }，content 又是块数组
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

/** 某个侧边话题最近一次快照（sideTopic 事件），没有就是 undefined */
function lastSideTopic(events: readonly EngineSessionEvent[], topicId: string): SideTopic | undefined {
  let found: SideTopic | undefined
  for (const event of events) if (event.type === 'sideTopic' && event.topic.id === topicId) found = event.topic
  return found
}

/** 侧边话题最后一问已经有了结局（不再是 running） */
function sideSettled(events: readonly EngineSessionEvent[], topicId: string, turns = 1): boolean {
  const topic = lastSideTopic(events, topicId)
  return topic !== undefined && topic.turns.length === turns && latestSideTurn(topic).status !== 'running'
}

/** 把 sideDelta 按 offset 拼回去：每一截的 offset 都必须正好接在已有长度后面（端口注释里的那条规矩） */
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

/**
 * 端口语义的可执行定义：同一套用例同时跑在 FakeEngine 与真实的 OmpEngine 上。
 * make() 必须返回**尚未冻结工具表**的引擎；套件注册完两个测试工具后自己冻结。
 */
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
      // timeline 先发，随后才是 state:running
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
      // submit 必须在这一轮还在跑的时候就返回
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
      session.respond(interaction.id, { kind: 'approval', decision: 'approve', scope: 'once', feedback: null })
      await record.waitFor((events) => shape(events).includes('state:idle'), '答复后没有结束')
      expect(shape(record.events)).toContain('interactionResolved')
      expect(writeCalls.count).toBe(1)
      record.subscription.dispose()
    })

    test('C-INTERACTION-EXPIRED', async () => {
      const session = await openNew()
      const error = (() => {
        try {
          session.respond('does-not-exist', { kind: 'dismiss' })
        } catch (e) {
          return e
        }
        return undefined
      })()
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
      session.withdraw(item!.id)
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

      const error = (() => {
        try {
          session.withdraw('does-not-exist')
        } catch (e) {
          return e
        }
        return undefined
      })()
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('kernel.not_found')
      expect(session.queue().items).toHaveLength(1)
      await session.cancel()
      record.subscription.dispose()
    })

    /**
     * 目标的一生（审查 R-10）：设 → 暂停 → 改正文（仍暂停）→ 继续 → 清除。暂停 / 继续是幂等的；
     * 没有目标时暂停抛 kernel.not_found。
     */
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
      /* 两条会话互不依赖：并发开，顺带压一下同 cwd 下的开会话路径。 */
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
      // A（ask + write 级工具）每轮都要审批；B（full-access）从不出审批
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

    /*
     * C-CUSTOM-PROVIDER-CONFIGURED：手动加的服务商必须**当场**算「已配置」。真机上翻过车：写完 models.yml 之后
     * configured 仍报 false（判据只看凭据表），入口页于是挂着「还没有配置任何模型服务商」，而用户在设置页里明明刚加好。
     * 同时钉回读：编辑界面靠 providers() 带回的端点回填 API 格式与 Base URL，丢了就退回占位符。
     */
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
      /* 没有凭据表里的钥匙也照样算配置好了 —— 这就是 models.yml 里写死 key 的那一类服务商。 */
      expect(before.some((p) => p.id === 'conformance-mine')).toBe(false)
      await target.engine.models.removeCustomProvider('conformance-mine')
      expect((await target.engine.models.providers()).some((p) => p.id === 'conformance-mine')).toBe(false)
    })

    /**
     * MCP 在线目录检索（`mcp.catalog`）的**离线**契约点：空关键词不发请求、返回空数组。
     *
     * 只钉这一条，是因为真实目录是第三方服务：一致性子集跑在 `bun run all` 里，让 CI 依赖
     * registry.smithery.ai 的可用性与内容，等于给闸门装一个随时会红的外部开关。结果**形状**的
     * 校验（名字合法、正文能直接写盘）落在各实现自己的用例里，那里可以喂固定的报文。
     */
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

    /*
     * C-COMMANDS：命令表来自引擎（不是 Poietica 自己的清单）；本地命令「开始即返回、文字走 commandOutput、
     * 收口补 timelineReset 与 contextUsage（本地命令不走轮终，压缩后的读数只能在这里补）、回到 idle」；不认识的命令抛 engine.command_unknown，**不**当成一句话发给模型。
     */
    test('C-COMMANDS', async () => {
      const session = await openNew()
      const commands = await session.commands()
      const names = commands.map((command) => command.name)
      expect(names).toContain('compact')
      expect(new Set(names).size).toBe(names.length)
      expect(commands.find((command) => command.name === 'compact')?.source).toBe('builtin')
      /* GUI 宿主办不了的（搬目录、删会话文件）不进表，点名也不执行 */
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

    /*
     * C-SUBAGENT-UNKNOWN：子代理通道与后台作业的「不认识」口径。界面拿着的号可能是重开前的旧子代理、早已结束的作业：
     * 停止答 false、分页交空页（都不抛，面板照样画得出来）；只有「引导」要如实报 subagent_not_running —— 那句话没送到，
     * 静默吞掉就是撒谎。空文本先于一切报 invalid_params。
     */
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

    /*
     * C-DRAFT-CONTROLS：三个断言 —— 只读（调它**不开会话**）、默认姿态是 auto-edit、草稿给的 model / thinking / posture 原样回显。
     * 两个引擎比的是「草稿表怎么组装」：档位候选的**来源**各不一样（omp 烤在模型目录里、FakeEngine 由 opts 注入），
     * 所以这里只断言形状与回显。
     */
    test('C-DRAFT-CONTROLS', async () => {
      const openedBefore = target.openedCount?.() ?? null

      const draft = await target.engine.draftControls({})
      if (openedBefore !== null) expect(target.openedCount?.()).toBe(openedBefore)
      /* 默认姿态是 auto-edit，与 threads.create 同一条默认值。 */
      expect(draft.posture).toBe('auto-edit')
      expect(draft.planMode).toBe(false)
      expect(draft.goal).toBeNull()
      expect(draft.context).toBeNull()
      /*
       * 两档可用性也在草稿表里：入口页据此决定画不画计划 / 目标选择器。两个引擎都报**布尔**，真实现现读 agent 设置。
       */
      expect(typeof draft.available.plan).toBe('boolean')
      expect(typeof draft.available.goal).toBe('boolean')

      /* 草稿给的三格原样回显；模型取目录里第一条（两个引擎都至少有它）。 */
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

    /*
     * C-DEFAULT-SELECTION：「新对话默认模型 + 档位」是**一份**持久意图（omp 的 `modelRoles.default:档位`）。
     * 断言四件事：写它只发 onDidChangeDefaults、不发 onDidChange（不该让会话池换代）；读回原样；
     * 只换模型保留档位、null 去掉档位；草稿表（没给模型时）整份用这份意图。
     */
    test('C-DEFAULT-SELECTION', async () => {
      /* 目录可能是空的（替身没配模型）：意图照样能写能读，草稿表对目录外的 ref 原样回显 */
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

    /*
     * C-READ-PAGE：没开着的会话的冷读（SessionFilesPort.readPage，读写分离）。三件事：
     * - 与「重新打开会话再 page()」**逐页相同**（第一页与往前翻的那一页都比），带工具调用的轮也一样 —— 冷读与活会话是同一个产地；
     * - 只读：不开会话（openedCount 不动）；
     * - 口径同 EngineSession.page：认不出的子代理号交空页、不抛；文件不在报 session_file_missing。
     */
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
      /* 三次只读翻页互不依赖、也不开会话：并发取。 */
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

    /* 附带上下文（SubmitInput.context）只给模型：气泡上只有原文，重开以后也摘得干干净净 */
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

    /*
     * C-SIDE-*：侧边提问（omp 的 /btw）。端口语义只钉四件事：开问即返回、答案按 offset 流出并以整份快照收口；
     * 不碰主时间线与主状态；同一时刻只答一问；话题跟着会话文件走（重开读得回来）。
     */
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
      /* 不进主会话：主时间线一轮都没有，主状态一次都没变 */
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
      /* 第一问还在开问：第二问不排队、当场拒 */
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
      expect(session.cancelSide(null)).toBe(false)
      expect(session.cancelSide('no-such-topic')).toBe(false)
      expect(await session.sideTopics()).toEqual([])
    })

    test('C-SIDE-CANCEL', async () => {
      const session = await openNew()
      const record = recorder(session)
      target.script([[{ kind: 'text', text: 'never mind' }]])
      const topic = await session.askSide('stop me', null)
      expect(session.cancelSide('another-topic')).toBe(false)
      expect(session.cancelSide(topic.id)).toBe(true)
      await record.waitFor((events) => sideSettled(events, topic.id), '停止后没有收口')
      const stopped = lastSideTopic(record.events, topic.id)
      expect(stopped === undefined ? undefined : latestSideTurn(stopped).status).toBe('cancelled')
      expect(session.isBusy()).toBe(false)
      expect(session.cancelSide(null)).toBe(false)
      /* 停下之后马上能再问 */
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

    /*
     * C-SIDE-READ：没开着的会话的侧边话题冷读（SessionFilesPort.sideTopics，性能方案 P4）。
     * 与「重新打开会话再 sideTopics()」同一张表；只读（不开会话）；从没问过的交空表。
     */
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

    /*
     * C-COMMAND-CATALOG：不开会话的命令表。入口页（没有 history）不列只对已有对话有意义的命令（compact）；
     * 没开着的对话（history: true）列出来；冷表里的每一条活会话里都有（冷表少的只是要会话装起来才有的那些）。
     */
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
