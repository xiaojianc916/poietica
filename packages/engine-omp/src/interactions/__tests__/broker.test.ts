import { describe, expect, test } from 'bun:test'
import { applyOperation, EMPTY_AGENT_STATE } from '@poietica/agent-model'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { EngineErrorCode, type InteractionAnswer } from '@poietica/runtime-protocol'
import type { InteractionDraft } from '../broker'
import { InteractionBroker, type InteractionChange } from '../broker'
import { createUiContext } from '../ui-context'

function brokerWithRecorder(now = 1_000): {
  broker: InteractionBroker
  changes: InteractionChange[]
} {
  const changes: InteractionChange[] = []
  const broker = new InteractionBroker(() => now)
  broker.onChange((change) => changes.push(change))
  return { broker, changes }
}

function requested(changes: readonly InteractionChange[]): InteractionChange[] {
  return changes.filter((change) => change.type === 'requested')
}

function resolved(changes: readonly InteractionChange[]): InteractionChange[] {
  return changes.filter((change) => change.type === 'resolved')
}

const SELECT: InteractionDraft = { kind: 'select', title: '选一个', options: ['a', 'b'] }

describe('InteractionBroker 的生命周期', () => {
  test('R-08-4 监听者异常交给 onListenerError，其余监听者照常收到', () => {
    const errors: unknown[] = []
    const seen: InteractionChange[] = []
    const broker = new InteractionBroker(
      () => 1_000,
      (error) => errors.push(error),
    )
    const boom = new Error('监听者炸了')
    broker.onChange(() => {
      throw boom
    })
    broker.onChange((change) => seen.push(change))

    expect(() => void broker.ask(SELECT)).not.toThrow()
    expect(errors).toEqual([boom])
    expect(seen).toHaveLength(1)
  })

  test('没人答的交互一直挂着 —— 这正是每次开门都必须有人关门的原因', async () => {
    const { broker, changes } = brokerWithRecorder()

    const pending = broker.ask(SELECT)

    expect(broker.pendingCount()).toBe(1)
    expect(requested(changes)).toHaveLength(1)

    broker.answer(requested(changes)[0]!.id, { kind: 'select', value: 'a' })

    expect(await pending).toEqual({ kind: 'select', value: 'a' })
    expect(broker.pendingCount()).toBe(0)
  })

  test('答复不到的号如实说没有，而不是假装答上了', () => {
    const { broker } = brokerWithRecorder()

    expect(() => broker.answer('nobody-is-waiting', { kind: 'dismiss' })).toThrow(AppError)
    try {
      broker.answer('nobody-is-waiting', { kind: 'dismiss' })
    } catch (error) {
      expect((error as AppError).code).toBe(EngineErrorCode.interactionExpired)
    }
  })

  test('答复类型与请求类型不匹配要报错，dismiss 除外', async () => {
    const { broker, changes } = brokerWithRecorder()
    const pending = broker.ask(SELECT)
    const id = requested(changes)[0]!.id

    expect(() => broker.answer(id, { kind: 'confirm', value: true })).toThrow(AppError)
    try {
      broker.answer(id, { kind: 'confirm', value: true })
    } catch (error) {
      expect((error as AppError).code).toBe(SystemErrorCode.invalidParams)
    }
    expect(broker.pendingCount()).toBe(1)

    broker.answer(id, { kind: 'dismiss' })
    expect(await pending).toEqual({ kind: 'dismiss' })
  })

  test('createdAt / timeoutAt 由注入的 now 算出，绝不用真实时钟', () => {
    const { broker } = brokerWithRecorder(4_200)
    void broker.ask(SELECT, { timeoutMs: 250 })
    void broker.ask({ kind: 'confirm', title: 'sure?', message: '继续吗' })

    const [first, second] = broker.pending()
    expect(first?.createdAt).toBe(4_200)
    expect(first?.timeoutAt).toBe(4_450)
    expect(second?.timeoutAt).toBeNull()
  })

  test('待答列表最老的在前', () => {
    const { broker } = brokerWithRecorder()
    void broker.ask({ kind: 'confirm', title: '先问的', message: '' })
    void broker.ask({ kind: 'confirm', title: '后问的', message: '' })

    expect(broker.pending().map((held) => (held.kind === 'confirm' ? held.title : ''))).toEqual(['先问的', '后问的'])
  })

  test('超时收掉这次交互并告诉屏幕为什么', async () => {
    const { broker, changes } = brokerWithRecorder()
    const pending = broker.ask(SELECT, { timeoutMs: 5 })

    expect(await pending).toEqual({ kind: 'dismiss' })

    expect(requested(changes)).toHaveLength(1)
    expect(resolved(changes)).toHaveLength(1)
    expect(resolved(changes)[0]?.answer).toEqual({ kind: 'dismiss' })
    expect(resolved(changes)[0]?.interaction.kind).toBe('select')
    expect(broker.pendingCount()).toBe(0)
  })

  test('resolved 带原交互与答复，投影器据此把卡片改成终态', async () => {
    const { broker, changes } = brokerWithRecorder()
    const pending = broker.ask({
      kind: 'approval',
      tool: 'bash',
      title: '允许使用工具：bash',
      detail: 'Command: ls',
      allowSessionScope: true,
    })
    const answer: InteractionAnswer = {
      kind: 'approval',
      decision: 'approve',
      scope: 'session',
      feedback: null,
    }
    broker.answer(requested(changes)[0]!.id, answer)
    await pending

    const done = resolved(changes)[0]!
    expect(done.resolved).toBe(true)
    expect(done.answer).toEqual(answer)
    expect(done.interaction.kind === 'approval' && done.interaction.tool).toBe('bash')
  })

  test('答复过的那一条再答复一次就是过期', async () => {
    const { broker, changes } = brokerWithRecorder()
    const pending = broker.ask(SELECT)
    const id = requested(changes)[0]!.id
    broker.answer(id, { kind: 'select', value: null })
    await pending

    expect(() => broker.answer(id, { kind: 'select', value: 'a' })).toThrow(AppError)
  })
})

describe('中止信号（迁移自 dialog-abort）', () => {
  test('后来中止的信号收掉这次交互', async () => {
    const { broker, changes } = brokerWithRecorder()
    const controller = new AbortController()
    const pending = broker.ask(SELECT, { signal: controller.signal })

    controller.abort()

    expect(await pending).toEqual({ kind: 'dismiss' })
    expect(resolved(changes)).toHaveLength(1)
    expect(broker.pendingCount()).toBe(0)
  })

  test('已经作废的信号也要收掉交互，而不是挂着它', async () => {
    const { broker, changes } = brokerWithRecorder()
    const controller = new AbortController()

    controller.abort()

    const pending = broker.ask(SELECT, { signal: controller.signal })

    expect(await pending).toEqual({ kind: 'dismiss' })
    expect(broker.pendingCount()).toBe(0)
    expect(resolved(changes)).toHaveLength(0)
  })

  test('已经作废的信号压根不把交互摆到人面前', async () => {
    const { broker, changes } = brokerWithRecorder()
    const controller = new AbortController()
    controller.abort()

    await broker.ask(SELECT, { signal: controller.signal })

    expect(changes).toEqual([])
    expect(broker.pending()).toEqual([])
  })
})

const BASH_APPROVAL = { toolName: 'bash', title: '允许使用工具：bash', detail: '', allowSessionScope: true }

describe('取消一轮时的清场（迁移自 cancel-drains-dialogs）', () => {
  test('取消一轮收掉它正在等的那次审批', () => {
    const ops = [
      {
        op: 'interaction.upsert' as const,
        interaction: {
          interactionId: 'i1',
          interactionKind: 'approval' as const,
          toolCallId: 'bash',
          state: 'pending' as const,
          request: BASH_APPROVAL,
        },
      },
      {
        op: 'interaction.upsert' as const,
        interaction: {
          interactionId: 'i1',
          interactionKind: 'approval' as const,
          toolCallId: 'bash',
          state: 'cancelled' as const,
          request: BASH_APPROVAL,
        },
      },
    ]

    let state = EMPTY_AGENT_STATE
    for (const op of ops) state = applyOperation(state, op).state

    expect([...state.interactions.values()].map((held) => ({ id: held.interactionId, state: held.state }))).toEqual([
      { id: 'i1', state: 'cancelled' },
    ])
  })

  test('清场把 agent 卡着的每一条 promise 都兑现', async () => {
    const { broker } = brokerWithRecorder()

    const first = broker.ask({ kind: 'select', title: 'Allow tool: bash', options: ['Approve', 'Deny'] })
    const second = broker.ask({ kind: 'question', questions: [] })
    const third = broker.ask({ kind: 'confirm', title: 'sure?', message: '' })

    expect(broker.cancelAll()).toBe(3)
    expect(await first).toEqual({ kind: 'dismiss' })
    expect(await second).toEqual({ kind: 'dismiss' })
    expect(await third).toEqual({ kind: 'dismiss' })
  })

  test('清场是幂等的，也不会打扰已经答过的那一条', async () => {
    const { broker, changes } = brokerWithRecorder()
    const settled = broker.ask(SELECT)
    broker.answer(requested(changes)[0]!.id, { kind: 'select', value: 'Approve' })

    expect(await settled).toEqual({ kind: 'select', value: 'Approve' })
    expect(broker.cancelAll()).toBe(0)
  })

  test('R-08-3 toUpstream 抛错时 ask 的 Promise 以该错误 reject，而不是挂着', async () => {
    const { broker } = brokerWithRecorder()
    const boom = new Error('翻不上游')
    const pending = broker.ask(SELECT, () => {
      throw boom
    })

    expect(() => broker.cancelAll()).not.toThrow()
    await expect(pending).rejects.toBe(boom)
    expect(broker.pendingCount()).toBe(0)
  })
})

describe('uiContext：omp 的对话框走 broker（12 页 §8.3）', () => {
  test('approve：有 session 档时 approve+session 折成 session 并写会话放行', async () => {
    const { broker } = brokerWithRecorder()
    const granted: string[] = []
    const ui = createUiContext(broker, { grantTool: (tool) => granted.push(tool) })

    const pending = ui.approve!({
      full: 'Allow tool: bash\nCommand: rm -rf build',
      compact: 'bash: rm -rf build',
      session: 'Approve bash for this session',
    })
    const asked = broker.pending()[0]
    expect(asked?.kind).toBe('approval')
    expect(asked?.kind === 'approval' && asked.allowSessionScope).toBe(true)
    expect(asked?.kind === 'approval' && asked.detail).toBe('Command: rm -rf build')

    broker.answer(asked!.id, { kind: 'approval', decision: 'approve', scope: 'session', feedback: null })

    expect(await pending).toBe('session')
    expect(granted).toEqual(['bash'])
  })

  test('approve：只批一次是 once，没有 session 档时不画「本次会话都放行」', async () => {
    const { broker } = brokerWithRecorder()
    const granted: string[] = []
    const ui = createUiContext(broker, { grantTool: (tool) => granted.push(tool) })

    const pending = ui.approve!({ full: 'Allow tool: read\nPath: a.ts', compact: 'read a.ts' })
    const asked = broker.pending()[0]
    expect(asked?.kind === 'approval' && asked.allowSessionScope).toBe(false)

    broker.answer(asked!.id, { kind: 'approval', decision: 'approve', scope: 'once', feedback: null })

    expect(await pending).toBe('once')
    expect(granted).toEqual([])
  })

  test('approve：拒绝 / 没人答都是 deny；grants 不伪造 { grant, always }', async () => {
    const { broker } = brokerWithRecorder()
    const granted: string[] = []
    const ui = createUiContext(broker, { grantTool: (tool) => granted.push(tool) })
    const prompt = {
      full: 'Allow tool: bash\nCommand: ls',
      compact: 'bash: ls',
      session: 'Approve bash for this session',
      grants: [{ scope: 'target' as const, label: 'Approve File', alwaysLabel: 'Always Approve File' }],
    }

    const rejected = ui.approve!(prompt)
    broker.answer(broker.pending()[0]!.id, { kind: 'approval', decision: 'reject', scope: 'once', feedback: null })
    expect(await rejected).toBe('deny')

    const timedOut = ui.approve!(prompt, { timeout: 5 })
    expect(await timedOut).toBe('deny')
    expect(granted).toEqual([])
  })

  test('approve：认不出 Allow tool: 就 deny，不编一个工具名', async () => {
    const { broker } = brokerWithRecorder()
    const ui = createUiContext(broker)
    const pending = ui.approve!({ full: 'Which one?', compact: 'which' })
    expect(await pending).toBe('deny')
    expect(broker.pendingCount()).toBe(0)
  })

  test('普通 select 交出选中的标签，没人答是 undefined', async () => {
    const { broker } = brokerWithRecorder()
    const ui = createUiContext(broker)

    const picked = ui.select('哪一条？', ['甲', { label: '乙', description: '说明' }])
    expect(broker.pending()[0]?.kind).toBe('select')
    broker.answer(broker.pending()[0]!.id, { kind: 'select', value: '乙' })
    expect(await picked).toBe('乙')

    const dismissed = ui.select('哪一条？', ['甲', '乙'])
    broker.answer(broker.pending()[0]!.id, { kind: 'dismiss' })
    expect(await dismissed).toBeUndefined()
  })

  test('confirm 的缺席只能是不确认', async () => {
    const { broker } = brokerWithRecorder()
    const ui = createUiContext(broker)

    const yes = ui.confirm('继续吗', '会改文件')
    broker.answer(broker.pending()[0]!.id, { kind: 'confirm', value: true })
    expect(await yes).toBe(true)

    const gone = ui.confirm('继续吗', '会改文件', { timeout: 5 })
    expect(await gone).toBe(false)
  })

  test('input 与 editor 是同一个交互的两支', async () => {
    const { broker } = brokerWithRecorder()
    const ui = createUiContext(broker)

    const one = ui.input('名字', '占位')
    expect(broker.pending()[0]).toMatchObject({ kind: 'input', placeholder: '占位', multiline: false })
    broker.answer(broker.pending()[0]!.id, { kind: 'input', value: '甲' })
    expect(await one).toBe('甲')

    const many = ui.editor('正文', '预填')
    expect(broker.pending()[0]).toMatchObject({ kind: 'input', placeholder: '预填', multiline: true })
    broker.answer(broker.pending()[0]!.id, { kind: 'dismiss' })
    expect(await many).toBeUndefined()
  })

  test('一道题都认不出的 askDialog 如实收成取消，而不是挂死', async () => {
    const { broker } = brokerWithRecorder()
    const ui = createUiContext(broker)

    const askDialog = ui.askDialog
    if (askDialog === undefined) throw new Error('ui-context 必须实现 askDialog')
    expect(await askDialog.call(ui, [])).toBeUndefined()
    expect(broker.pendingCount()).toBe(0)
  })

  test('方法摘下来裸调也认得 broker：omp 的 ask 工具就是这么调 askDialog 的', async () => {
    const { broker } = brokerWithRecorder()
    const ui = createUiContext(broker)
    const { askDialog, select, confirm, input, editor } = ui
    if (askDialog === undefined) throw new Error('ui-context 必须实现 askDialog')
    const asked = askDialog([{ id: 'q1', question: '周末怎么过？', options: [{ label: '睡觉' }, { label: '出门' }] }])
    const pending = broker.pending()[0]
    expect(pending?.kind).toBe('question')
    if (pending?.kind !== 'question') throw new Error('应当发出一组题')
    broker.answer(pending.id, {
      kind: 'question',
      answers: { q1: { selected: [pending.questions[0]!.options[1]!.id], custom: null } },
    })
    expect(await asked).toMatchObject({ kind: 'submit' })

    for (const dialog of [select('选一个', ['a']), confirm('继续吗', '?'), input('写一句'), editor('正文')]) {
      broker.answer(broker.pending()[0]!.id, { kind: 'dismiss' })
      await dialog
    }
    expect(broker.pendingCount()).toBe(0)
  })
})
