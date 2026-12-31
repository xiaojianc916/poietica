import { describe, expect, test } from 'bun:test'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { EngineErrorCode, type InteractionAnswer } from '@poietica/runtime/contract'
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
  test('监听者异常交给 onListenerError，其余监听者照常收到', () => {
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

  test('答复后兑现并收口；答复不到的号或类型不匹配如实报错，dismiss 除外', async () => {
    const { broker, changes } = brokerWithRecorder()
    const pending = broker.ask(SELECT)
    const id = requested(changes)[0]!.id
    expect(broker.pendingCount()).toBe(1)

    expect(() => broker.answer('nobody-is-waiting', { kind: 'dismiss' })).toThrow(AppError)
    try {
      broker.answer('nobody-is-waiting', { kind: 'dismiss' })
    } catch (error) {
      expect((error as AppError).code).toBe(EngineErrorCode.interactionExpired)
    }
    try {
      broker.answer(id, { kind: 'confirm', value: true })
    } catch (error) {
      expect((error as AppError).code).toBe(SystemErrorCode.invalidParams)
    }
    expect(broker.pendingCount()).toBe(1)

    broker.answer(id, { kind: 'select', value: 'a' })
    expect(await pending).toEqual({ kind: 'select', value: 'a' })
    expect(broker.pendingCount()).toBe(0)
    expect(() => broker.answer(id, { kind: 'select', value: 'b' })).toThrow(AppError)
  })

  test('超时收掉这次交互并告诉屏幕为什么', async () => {
    const { broker, changes } = brokerWithRecorder()
    const pending = broker.ask(SELECT, { timeoutMs: 5 })

    expect(await pending).toEqual({ kind: 'dismiss' })
    expect(requested(changes)).toHaveLength(1)
    expect(resolved(changes)[0]?.answer).toEqual({ kind: 'dismiss' })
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
})

describe('中止信号与清场', () => {
  test('中止的信号收掉这次交互；已作废的不摆到人面前', async () => {
    const first = brokerWithRecorder()
    const controller = new AbortController()
    const pending = first.broker.ask(SELECT, { signal: controller.signal })
    controller.abort()
    expect(await pending).toEqual({ kind: 'dismiss' })
    expect(first.broker.pendingCount()).toBe(0)

    const second = brokerWithRecorder()
    const already = new AbortController()
    already.abort()
    expect(await second.broker.ask(SELECT, { signal: already.signal })).toEqual({ kind: 'dismiss' })
    expect(second.changes).toEqual([])
  })

  test('清场把卡着的每条 promise 都兑现；toUpstream 抛错时 ask 以该错误 reject', async () => {
    const { broker } = brokerWithRecorder()
    const first = broker.ask({ kind: 'select', title: 'Allow tool: bash', options: ['Approve', 'Deny'] })
    const second = broker.ask({ kind: 'confirm', title: 'sure?', message: '' })
    expect(broker.cancelAll()).toBe(2)
    expect(await first).toEqual({ kind: 'dismiss' })
    expect(await second).toEqual({ kind: 'dismiss' })
    expect(broker.cancelAll()).toBe(0)

    const boom = new Error('翻不上游')
    const failing = broker.ask(SELECT, () => {
      throw boom
    })
    expect(() => broker.cancelAll()).not.toThrow()
    await expect(failing).rejects.toBe(boom)
    expect(broker.pendingCount()).toBe(0)
  })
})

describe('uiContext：omp 的对话框走 broker', () => {
  test('approve：session 档写会话放行并折成 session；只批一次是 once', async () => {
    const { broker } = brokerWithRecorder()
    const granted: string[] = []
    const ui = createUiContext(broker, { grantTool: (tool) => granted.push(tool) })

    const pending = ui.approve!({
      full: 'Allow tool: bash\nCommand: rm -rf build',
      compact: 'bash: rm -rf build',
      session: 'Approve bash for this session',
    })
    const asked = broker.pending()[0]
    expect(asked?.kind === 'approval' && asked.allowSessionScope).toBe(true)
    expect(asked?.kind === 'approval' && asked.detail).toBe('Command: rm -rf build')
    broker.answer(asked!.id, { kind: 'approval', decision: 'approve', scope: 'session', feedback: null })
    expect(await pending).toBe('session')
    expect(granted).toEqual(['bash'])

    const once = ui.approve!({ full: 'Allow tool: read\nPath: a.ts', compact: 'read a.ts' })
    const askedOnce = broker.pending()[0]
    expect(askedOnce?.kind === 'approval' && askedOnce.allowSessionScope).toBe(false)
    broker.answer(askedOnce!.id, { kind: 'approval', decision: 'approve', scope: 'once', feedback: null })
    expect(await once).toBe('once')
  })

  test('approve：拒绝、超时与认不出的标题都是 deny，不发伪造的 grants', async () => {
    const { broker } = brokerWithRecorder()
    const granted: string[] = []
    const ui = createUiContext(broker, { grantTool: (tool) => granted.push(tool) })
    const prompt = {
      full: 'Allow tool: bash\nCommand: ls',
      compact: 'bash: ls',
      session: 'Approve bash for this session',
    }
    const rejected = ui.approve!(prompt)
    broker.answer(broker.pending()[0]!.id, { kind: 'approval', decision: 'reject', scope: 'once', feedback: null })
    expect(await rejected).toBe('deny')
    expect(await ui.approve!(prompt, { timeout: 5 })).toBe('deny')
    expect(await ui.approve!({ full: 'Which one?', compact: 'which' })).toBe('deny')
    expect(granted).toEqual([])
    expect(broker.pendingCount()).toBe(0)
  })
})
