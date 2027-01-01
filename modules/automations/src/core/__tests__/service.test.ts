import { describe, expect, test } from 'bun:test'
import { AppError } from '@poietica/foundation'
import { createTestLogger } from '@poietica/testing/core'
import type { WorkspacesService } from '@poietica/workspace/services'
import type { AutomationDraft } from '../../contract/entities'
import { DEFAULT_RUN_TIMEOUT_SECONDS } from '../../contract/entities'
import { createRunner } from '../runner'
import { createAutomationsService } from '../service'
import { stubWorkspaces, testWorkspace, unitDeps } from './helpers'

function draftOf(overrides: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    title: '风险扫描',
    prompt: '检查最近 24 小时',
    schedule: { cron: '0 10 * * *', at: null, timeZone: 'Asia/Shanghai' },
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

function build(workspaces?: WorkspacesService) {
  const d = unitDeps(workspaces === undefined ? {} : { workspaces })
  const logger = createTestLogger()
  const runner = createRunner({
    repo: d.repo,
    conversation: d.conversation,
    workspaces: d.workspaces,
    clock: d.clock,
    logger,
    emitRunUpdated: () => undefined,
    emitAttention: () => undefined,
    emitChanged: () => undefined,
  })
  return {
    ...d,
    service: createAutomationsService({
      repo: d.repo,
      runner,
      conversation: d.conversation,
      workspaces: d.workspaces,
      clock: d.clock,
      logger,
    }),
    runner,
  }
}

function codeOf(fn: () => unknown): string | null {
  try {
    fn()
    return null
  } catch (e) {
    return e instanceof AppError ? e.code : String(e)
  }
}

describe('automations service', () => {
  test('runNow：已有运行中的记录 → already_running', async () => {
    const { service, db } = build()
    const automation = service.create(draftOf())
    await service.runNow(automation.id)
    const err = await service.runNow(automation.id).catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('automations.already_running')
    db.close()
  })

  test('历史只保留最近 50 条已收口的运行记录', async () => {
    const { service, repo, db } = build()
    const automation = service.create(draftOf())
    for (let i = 0; i < 55; i++) {
      const run = await service.runNow(automation.id)
      repo.updateRun({ ...run, outcome: 'succeeded', settledAt: i })
    }
    const runs = repo.runs(automation.id, 100)
    expect(runs.length).toBe(51)
    expect(runs.filter((run) => run.outcome === 'succeeded').length).toBe(51)
    repo.trimRuns(automation.id)
    expect(repo.runs(automation.id, 100).length).toBe(50)
    db.close()
  })

  test('裁剪不会删掉还在跑的那一条：它被 60 条更新的跳过挤出前 50 也不删', async () => {
    const { service, repo, db } = build()
    const automation = service.create(draftOf())
    const open = await service.runNow(automation.id)
    for (let i = 0; i < 60; i++) {
      repo.insertRunIfAbsent({ ...open, id: `skipped-${i}`, outcome: 'skipped', startedAt: i + 1, settledAt: i + 1 })
      repo.trimRuns(automation.id)
    }
    expect(repo.getRun(open.id)?.outcome).toBe('running')
    expect(repo.openRun(automation.id)?.id).toBe(open.id)
    expect(repo.runs(automation.id, 200).length).toBe(51)
    db.close()
  })

  test('删除任务：先取消运行中的记录，运行历史随之级联删除', async () => {
    const { service, repo, conversation, db } = build()
    const automation = service.create(draftOf())
    const run = await service.runNow(automation.id)
    await service.remove(automation.id)
    const threadId = run.threadId
    if (threadId === null) {
      throw new Error('运行记录没有关联线程')
    }
    expect(conversation.cancelled).toEqual([threadId])
    expect(repo.get(automation.id)).toBeNull()
    expect(repo.runs(automation.id, 10).length).toBe(0)
    db.close()
  })

  test('自定义规则：按规则算下一次，不写兼容 cron；换成 cron 计划就清掉规则', () => {
    const { service, clock, db } = build()
    const anchorAt = clock.now()
    const created = service.create(
      draftOf({
        schedule: {
          cron: null,
          at: null,
          timeZone: 'UTC',
          rule: { unit: 'minute', interval: 90, hour: 0, minute: 0, anchorAt },
        },
      }),
    )
    expect(created.nextRunAt).toBe(anchorAt + 90 * 60_000)
    expect(created.schedule.rule?.unit).toBe('minute')
    expect(created.schedule.cron).toBeNull()

    const cleared = service.update(created.id, { schedule: { cron: '0 10 * * *', at: null, timeZone: 'UTC' } })
    expect(cleared.schedule.rule).toBeNull()
    expect(cleared.schedule.cron).toBe('0 10 * * *')
    expect(cleared.nextRunAt).not.toBeNull()
    db.close()
  })

  test('单次运行时限：缺省 600 秒；0 不限时；null 恢复缺省；越界拒绝且不落库', () => {
    const { service, db } = build()
    const created = service.create(draftOf())
    expect(created.timeoutSeconds).toBe(DEFAULT_RUN_TIMEOUT_SECONDS)
    expect(service.create(draftOf({ timeoutSeconds: 0 })).timeoutSeconds).toBe(0)
    const custom = service.create(draftOf({ timeoutSeconds: 3600 }))
    expect(service.update(custom.id, { timeoutSeconds: null }).timeoutSeconds).toBe(DEFAULT_RUN_TIMEOUT_SECONDS)
    const err = (() => {
      try {
        service.update(created.id, { timeoutSeconds: 10 })
        return null
      } catch (e) {
        return e as { code?: string }
      }
    })()
    expect(err?.code).toBe('automations.invalid_timeout')
    expect(service.get(created.id).timeoutSeconds).toBe(DEFAULT_RUN_TIMEOUT_SECONDS)
    db.close()
  })

  test('工作区校验：不存在、目录缺失、工作树工作区都拒绝创建与更新', () => {
    const missing = build()
    expect(codeOf(() => missing.service.create(draftOf({ workspaceId: 'nope' })))).toBe('automations.invalid_workspace')
    const valid = missing.service.create(draftOf())
    expect(codeOf(() => missing.service.update(valid.id, { workspaceId: 'nope' }))).toBe(
      'automations.invalid_workspace',
    )
    expect(missing.repo.get(valid.id)!.workspaceId).toBe('ws1')
    missing.db.close()

    const gone = build(stubWorkspaces([{ ...testWorkspace('gone'), exists: false }]))
    expect(codeOf(() => gone.service.create(draftOf({ workspaceId: 'gone' })))).toBe('automations.invalid_workspace')
    gone.db.close()

    const worktree = build(stubWorkspaces([{ ...testWorkspace('wt'), mode: 'worktree', sourceWorkspaceId: 'ws1' }]))
    expect(codeOf(() => worktree.service.create(draftOf({ workspaceId: 'wt' })))).toBe('automations.invalid_workspace')
    worktree.db.close()
  })
})
