import { describe, expect, test } from 'bun:test'
import { createTestLogger } from '@poietica/testing/core'
import type { AutomationDraft, AutomationRun } from '../../contract/entities'
import { createRunner } from '../runner'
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
      clientTurnId: 'c1',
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
})
