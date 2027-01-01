import { describe, expect, test } from 'bun:test'
import { createTestLogger } from '@poietica/testing/core'
import type { AutomationDraft, AutomationRun } from '../../contract/entities'
import { DEFAULT_RUN_TIMEOUT_SECONDS } from '../../contract/entities'
import {
  AUTO_SUMMARY_LIMIT,
  attemptTokenOf,
  createRunner,
  ORPHANED_RUN_IDLE_MS,
  ORPHANED_RUN_MESSAGE,
  summaryFromReply,
  timeoutMessageOf,
} from '../runner'
import { createAutomationsService } from '../service'
import { unitDeps } from './helpers'

function draftOf(overrides: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    title: '晨会动态',
    prompt: '汇总进展',
    schedule: { cron: '*/1 * * * *', at: null, timeZone: 'UTC' },
    workspaceId: 'ws1',
    posture: 'auto-edit',
    model: null,
    thinking: null,
    threadMode: 'new',
    threadId: null,
    notify: 'attention',
    catchUp: true,
    ...overrides,
  }
}

function build() {
  const d = unitDeps()
  const logger = createTestLogger()
  const runs: AutomationRun[] = []
  const runner = createRunner({
    repo: d.repo,
    conversation: d.conversation,
    workspaces: d.workspaces,
    clock: d.clock,
    logger,
    emitRunUpdated: (run) => runs.push(run),
    emitAttention: () => undefined,
    emitChanged: () => undefined,
  })
  const service = createAutomationsService({
    repo: d.repo,
    runner,
    conversation: d.conversation,
    workspaces: d.workspaces,
    clock: d.clock,
    logger,
  })
  return { ...d, logger, runner, service, runs }
}

describe('automations runner（R-06）', () => {
  test('A1 提交未送达：运行收成 failed，任务不再被占用', async () => {
    const { repo, runner, service, runs, db } = build()
    const automation = service.create(draftOf())
    const run = await service.runNow(automation.id)
    const threadId = run.threadId
    if (threadId === null) throw new Error('运行没有关联线程')
    const before = runs.length

    runner.onSubmissionFailed({
      threadId,
      clientTurnId: attemptTokenOf(run),
      deliverAs: 'turn',
      error: { code: 'engine.provider_unavailable', message: '凭据不存在' },
    })

    const settled = repo.getRun(run.id)!
    expect(settled.outcome).toBe('failed')
    expect(settled.message).toContain('凭据不存在')
    expect(settled.settledAt).not.toBeNull()
    expect(runner.isRunning(automation.id)).toBe(false)
    expect(runs.length).toBe(before + 1)
    expect(repo.get(automation.id)!.issue).toBeNull()

    const next = await service.runNow(automation.id)
    expect(next.outcome).toBe('running')
    db.close()
  })

  test('A3 运行中插话失败不算运行失败：followUp 的失败被忽略', async () => {
    const { repo, runner, service, db } = build()
    const automation = service.create(draftOf())
    const run = await service.runNow(automation.id)
    const threadId = run.threadId
    if (threadId === null) throw new Error('运行没有关联线程')

    runner.onSubmissionFailed({
      threadId,
      clientTurnId: 'c2',
      deliverAs: 'followUp',
      error: { code: 'engine.busy', message: '插话没排上' },
    })

    expect(repo.getRun(run.id)!.outcome).toBe('running')
    expect(runner.isRunning(automation.id)).toBe(true)
    db.close()
  })

  test('A5 对话被删除：运行收成 cancelled，且不在任务卡片上挂 issue', async () => {
    const { repo, runner, service, runs, db } = build()
    const automation = service.create(draftOf())
    const run = await service.runNow(automation.id)
    const threadId = run.threadId
    if (threadId === null) throw new Error('运行没有关联线程')

    runner.onThreadRemoved({ threadId })

    const settled = repo.getRun(run.id)!
    expect(settled.outcome).toBe('cancelled')
    expect(settled.message).toBe('运行所在的对话已被删除')
    expect(settled.settledAt).not.toBeNull()
    expect(runner.isRunning(automation.id)).toBe(false)
    expect(repo.get(automation.id)!.issue).toBeNull()
    expect(runs.at(-1)!.outcome).toBe('cancelled')
    db.close()
  })

  test('A6 别的回合结束与失败都不结算自动化运行，归属匹配才结算', async () => {
    const { repo, runner, service, conversation, db } = build()
    const automation = service.create(draftOf())
    const run = await service.runNow(automation.id)
    const threadId = run.threadId!

    await runner.onTurnSettled({ threadId, clientTurnId: 'user-turn', outcome: 'completed', error: null })
    runner.onSubmissionFailed({
      threadId,
      clientTurnId: 'user-turn',
      deliverAs: 'turn',
      error: { code: 'engine.busy', message: '用户的提交失败' },
    })
    expect(repo.getRun(run.id)!.outcome).toBe('running')

    await runner.onTurnSettled({ threadId, clientTurnId: attemptTokenOf(run), outcome: 'completed', error: null })
    expect(repo.getRun(run.id)!.outcome).toBe('succeeded')
    expect(conversation.cancelled).toHaveLength(0)
    db.close()
  })

  test('A7 超时只取消仍属于本次运行的回合，不打断同对话后续用户回合', async () => {
    const { repo, service, conversation, clock, db } = build()
    const automation = service.create(draftOf())
    const run = await service.runNow(automation.id)
    const threadId = run.threadId!
    conversation.setState(threadId, 'running')
    conversation.activate(threadId, 'user-next-turn')

    clock.advance(DEFAULT_RUN_TIMEOUT_SECONDS * 1000 + 5_000)
    expect(repo.getRun(run.id)).toMatchObject({
      outcome: 'failed',
      message: timeoutMessageOf(DEFAULT_RUN_TIMEOUT_SECONDS),
    })
    expect(conversation.cancelled).toHaveLength(0)
    db.close()
  })

  test('A8 运行中的对话回到 idle 且收不到结束事件：超时后按孤儿回收并释放运行位', async () => {
    const { repo, runner, service, clock, db } = build()
    const automation = service.create(draftOf())
    const run = await service.runNow(automation.id)

    clock.advance(ORPHANED_RUN_IDLE_MS)
    expect(repo.getRun(run.id)!.outcome).toBe('running')
    clock.advance(5_000)
    expect(repo.getRun(run.id)).toMatchObject({ outcome: 'failed', message: ORPHANED_RUN_MESSAGE })
    expect(runner.isRunning(automation.id)).toBe(false)
    db.close()
  })

  test('A9 回合完成未汇报时自动取最终助手回复作摘要；已有汇报不被覆盖', async () => {
    const { repo, runner, service, conversation, db } = build()
    const automation = service.create(draftOf())
    const first = await service.runNow(automation.id)
    conversation.setReply(first.threadId!, attemptTokenOf(first), '检查完成：发现 2 个失败')
    await runner.onTurnSettled({
      threadId: first.threadId!,
      clientTurnId: attemptTokenOf(first),
      outcome: 'completed',
      error: null,
    })
    expect(repo.getRun(first.id)).toMatchObject({ outcome: 'succeeded', summary: '检查完成：发现 2 个失败' })

    const second = await service.runNow(automation.id)
    service.report(second.threadId!, '模型主动汇报的结论', true)
    conversation.setReply(second.threadId!, attemptTokenOf(second), '最终助手回复原文')
    await runner.onTurnSettled({
      threadId: second.threadId!,
      clientTurnId: attemptTokenOf(second),
      outcome: 'completed',
      error: null,
    })
    expect(repo.getRun(second.id)).toMatchObject({
      outcome: 'succeeded',
      summary: '模型主动汇报的结论',
      attention: true,
    })
    db.close()
  })

  test('A10 自动摘要截断到上限且不切断代理对；读取失败仍正常收口', async () => {
    const long = `${'甲'.repeat(AUTO_SUMMARY_LIMIT - 3)}😀尾巴`
    const clipped = summaryFromReply(long)
    expect(clipped!.length).toBeLessThanOrEqual(AUTO_SUMMARY_LIMIT)
    expect(clipped!.endsWith('…')).toBe(true)
    expect(clipped!.isWellFormed()).toBe(true)

    const { repo, runner, service, conversation, db } = build()
    const automation = service.create(draftOf())
    const run = await service.runNow(automation.id)
    conversation.finalReply = async () => {
      throw new Error('读不到会话正文')
    }
    await runner.onTurnSettled({
      threadId: run.threadId!,
      clientTurnId: attemptTokenOf(run),
      outcome: 'completed',
      error: null,
    })
    expect(repo.getRun(run.id)).toMatchObject({ outcome: 'succeeded', summary: null })
    db.close()
  })
})
