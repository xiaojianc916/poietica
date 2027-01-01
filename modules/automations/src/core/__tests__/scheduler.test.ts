import { describe, expect, test } from 'bun:test'
import { createTestLogger } from '@poietica/testing/core'
import type { AutomationDraft } from '../../contract/entities'
import { DISPATCH_RETRY_BASE_MS } from '../repository'
import { createRunner } from '../runner'
import { createScheduler, scheduledRunId } from '../scheduler'
import { createAutomationsService } from '../service'
import { testWorkspace, type UnitDeps, unitDeps } from './helpers'

const MINUTE = 60_000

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

function build(overrides: { readonly workspaces?: UnitDeps['workspaces'] } = {}) {
  const d = unitDeps(overrides)
  const workspaces = d.workspaces
  const logger = createTestLogger()
  const runs: string[] = []
  const runner = createRunner({
    repo: d.repo,
    conversation: d.conversation,
    workspaces,
    clock: d.clock,
    logger,
    emitRunUpdated: (run) => runs.push(run.id),
    emitAttention: () => undefined,
    emitChanged: () => undefined,
  })
  const scheduler = createScheduler({ repo: d.repo, runner, clock: d.clock, logger })
  const service = createAutomationsService({
    repo: d.repo,
    runner,
    conversation: d.conversation,
    workspaces,
    clock: d.clock,
    logger,
    onScheduleChanged: () => scheduler.refresh(),
  })
  return { ...d, logger, runner, scheduler, service, runs }
}

describe('scheduler', () => {
  test('start 按 next_run_at 精确定时；创建更早任务会立即重排唤醒时刻', async () => {
    const { repo, scheduler, service, clock, conversation, db } = build()
    const dispose = scheduler.start()
    const late = service.create(draftOf({ schedule: { cron: '0 9 * * *', at: null, timeZone: 'UTC' } }))
    const soonAt = clock.now() + 60_000
    const soon = service.create(draftOf({ title: '一分钟内', schedule: { cron: null, at: soonAt, timeZone: 'UTC' } }))
    expect(late.nextRunAt!).toBeGreaterThan(soonAt)

    await clock.advanceAsync(60_000 - 1)
    expect(conversation.created).toHaveLength(0)
    await clock.advanceAsync(1)
    expect(conversation.created).toHaveLength(1)
    expect(conversation.created[0]!.title).toBe('一分钟内')
    expect(repo.runs(soon.id, 10)[0]!.trigger).toBe('schedule')
    expect(repo.runs(late.id, 10)).toHaveLength(0)
    dispose.dispose()
    db.close()
  })

  test('删除最后一个任务后撤销定时器', async () => {
    const { scheduler, service, clock, db } = build()
    const dispose = scheduler.start()
    const a = service.create(draftOf())
    expect(clock.pendingTimers()).toBe(1)
    await service.remove(a.id)
    expect(clock.pendingTimers()).toBe(0)
    dispose.dispose()
    db.close()
  })

  test('超过定时器单次上限的一次性任务分段等待，不会提前触发', async () => {
    const { repo, scheduler, service, clock, conversation, db } = build()
    const dispose = scheduler.start()
    const thirtyDays = 30 * 24 * 60 * 60 * 1000
    const a = service.create(draftOf({ schedule: { cron: null, at: clock.now() + thirtyDays, timeZone: 'UTC' } }))
    await clock.advanceAsync(thirtyDays - 1)
    expect(conversation.created).toHaveLength(0)
    await clock.advanceAsync(1)
    expect(conversation.created).toHaveLength(1)
    expect(repo.runs(a.id, 10)[0]!.outcome).toBe('running')
    dispose.dispose()
    db.close()
  })

  test('启动修复：一次性任务已经派发但运行未收口，不再补跑', async () => {
    const { repo, scheduler, service, clock, conversation, db } = build()
    const a = service.create(
      draftOf({ schedule: { cron: null, at: clock.now() + MINUTE, timeZone: 'UTC' }, catchUp: true }),
    )
    const due = a.nextRunAt!
    repo.insertRunIfAbsent({
      id: scheduledRunId(a.id, due),
      automationId: a.id,
      threadId: 'thread-before-crash',
      trigger: 'schedule',
      scheduledFor: due,
      startedAt: due,
      settledAt: null,
      outcome: 'running',
      message: null,
      summary: null,
      attention: false,
      dispatchStatus: 'dispatched',
      attempts: 1,
    })
    clock.advance(10 * MINUTE)
    scheduler.repairOnStartup()
    expect(repo.get(a.id)).toMatchObject({ enabled: false, nextRunAt: null })
    expect(repo.runs(a.id, 10)[0]).toMatchObject({ outcome: 'skipped', message: '错过：计划时间应用没有运行' })
    await scheduler.tick()
    expect(conversation.created).toHaveLength(0)
    db.close()
  })

  test('同一任务不并发运行：到期时已有运行中记录，记一条 skipped 并推进 next_run_at（审查 R-14）', async () => {
    const { repo, scheduler, service, clock, conversation, db } = build()
    const automation = service.create(draftOf())
    expect(automation.nextRunAt).not.toBeNull()

    clock.advance(MINUTE)
    await scheduler.tick()
    expect(repo.runs(automation.id, 10).length).toBe(1)
    expect(conversation.created.length).toBe(1)
    const first = repo.get(automation.id)!
    expect(first.nextRunAt).not.toBeNull()

    clock.advance(MINUTE)
    await scheduler.tick()
    const runs = repo.runs(automation.id, 10)
    expect(runs.length).toBe(2)
    expect(runs[0]!.outcome).toBe('skipped')
    expect(runs[0]!.message).toBe('上一次运行还没结束，跳过这一次')
    expect(conversation.created.length).toBe(1)
    const second = repo.get(automation.id)!
    expect(second.nextRunAt).not.toBe(first.nextRunAt)
    db.close()
  })

  test('有 issue 的任务不调度，修好后重新进入调度', async () => {
    const { repo, scheduler, service, clock, conversation, db } = build()
    const automation = service.create(draftOf())
    repo.setIssue(automation.id, '工作区已不存在', clock.now())
    clock.advance(MINUTE)
    await scheduler.tick()
    expect(conversation.created.length).toBe(0)
    expect(repo.runs(automation.id, 10).length).toBe(0)

    repo.setIssue(automation.id, null, clock.now())
    clock.advance(MINUTE)
    await scheduler.tick()
    expect(conversation.created.length).toBe(1)
    db.close()
  })

  test('启动修复：running/awaiting → failed（message 正确），并重算 next_run_at 与 issue', async () => {
    const { repo, scheduler, service, clock, conversation, db } = build()
    const automation = service.create(draftOf())
    await service.runNow(automation.id)
    expect(repo.openRun(automation.id)).not.toBeNull()

    scheduler.repairOnStartup()
    const runs = repo.runs(automation.id, 10)
    expect(runs[0]!.outcome).toBe('failed')
    expect(runs[0]!.message).toBe('应用退出时仍在运行')
    expect(runs[0]!.settledAt).toBe(clock.now())
    expect(repo.openRun(automation.id)).toBeNull()

    clock.advance(MINUTE)
    await scheduler.tick()
    expect(conversation.created.length).toBe(2)
    db.close()
  })

  test('工作区不可用：运行直接 failed，任务不挂 issue（下一次到点照常再试，审查 R-14）', async () => {
    let unavailable = false
    const { repo, service, db, runs } = build({
      workspaces: {
        get: (id) => (unavailable ? null : id === 'ws1' ? testWorkspace() : null),
        requireUsable(id) {
          if (unavailable) throw new Error('工作区文件夹已不存在')
          return testWorkspace(id)
        },
        list: () => (unavailable ? [] : [testWorkspace()]),
      },
    })
    const automation = service.create(draftOf())
    unavailable = true
    const run = await service.runNow(automation.id)
    expect(run.outcome).toBe('failed')
    expect(run.message).toBe('工作区文件夹已不存在')
    expect(run.settledAt).not.toBeNull()
    expect(runs).toContain(run.id)
    expect(repo.get(automation.id)!.issue).toBeNull()
    db.close()
  })

  test('派发瞬时失败：退避期内不重试，到期后沿用同一条运行与同一条对话重试', async () => {
    const base = unitDeps()
    let failures = 1
    const flaky = {
      ...base.conversation,
      async submit(input: Parameters<typeof base.conversation.submit>[0]) {
        if (failures > 0) {
          failures -= 1
          throw new Error('引擎忙')
        }
        return base.conversation.submit(input)
      },
    }
    const logger = createTestLogger()
    const runner = createRunner({
      repo: base.repo,
      conversation: flaky,
      workspaces: base.workspaces,
      clock: base.clock,
      logger,
      emitRunUpdated: () => undefined,
      emitAttention: () => undefined,
      emitChanged: () => undefined,
    })
    const scheduler = createScheduler({ repo: base.repo, runner, clock: base.clock, logger })
    const service = createAutomationsService({
      repo: base.repo,
      runner,
      conversation: flaky,
      workspaces: base.workspaces,
      clock: base.clock,
      logger,
    })
    const automation = service.create(draftOf())

    base.clock.advance(MINUTE)
    await scheduler.tick()
    const first = base.repo.runs(automation.id, 10)
    expect(first.length).toBe(1)
    expect(first[0]!.outcome).toBe('failed')
    expect(first[0]!.dispatchStatus).toBe('failed_to_dispatch')
    expect(base.repo.get(automation.id)!.retryAt).toBe(base.clock.now() + DISPATCH_RETRY_BASE_MS)

    base.clock.advance(DISPATCH_RETRY_BASE_MS - 1)
    await scheduler.tick()
    expect(base.repo.runs(automation.id, 10).length).toBe(1)

    base.clock.advance(1)
    await scheduler.tick()
    const runs = base.repo.runs(automation.id, 10)
    expect(runs.length).toBe(1)
    expect(runs[0]!.outcome).toBe('running')
    expect(runs[0]!.dispatchStatus).toBe('dispatched')
    expect(runs[0]!.attempts).toBe(2)
    expect(base.conversation.created.length).toBe(1)
    base.db.close()
  })

  test('次数上限：派发一次后停用，不再排下一次', async () => {
    const { service, scheduler, clock, conversation, repo, db } = build()
    const automation = service.create(draftOf({ maxRuns: 1 }))
    clock.advance(MINUTE)
    await scheduler.tick()
    expect(conversation.created.length).toBe(1)
    const after = repo.get(automation.id)!
    expect(after.runCount).toBe(1)
    expect(after.enabled).toBe(false)
    expect(after.nextRunAt).toBeNull()

    clock.advance(MINUTE)
    await scheduler.tick()
    expect(conversation.created.length).toBe(1)
    db.close()
  })

  test('截止时刻：下一次超过截止就停用；已过截止在认领前直接停用', async () => {
    const { service, scheduler, clock, conversation, repo, db } = build()
    const first = service.create(draftOf({ endAt: clock.now() + MINUTE + 30_000 }))
    clock.advance(MINUTE)
    await scheduler.tick()
    expect(conversation.created.length).toBe(1)
    expect(repo.get(first.id)!.enabled).toBe(false)
    expect(repo.get(first.id)!.nextRunAt).toBeNull()

    const second = service.create(draftOf({ title: '第二条', endAt: clock.now() + 5 * MINUTE }))
    clock.advance(10 * MINUTE)
    await scheduler.tick()
    expect(repo.get(second.id)!.enabled).toBe(false)
    expect(conversation.created.length).toBe(1)
    db.close()
  })
})
