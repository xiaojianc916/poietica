import { describe, expect, test } from 'bun:test'
import { createTestLogger } from '@poietica/test-kit'
import type { AutomationDraft } from '../../contract/entities'
import { createRunner } from '../runner'
import { createAutomationsService } from '../service'
import { unitDeps } from './helpers'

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

function build() {
  const d = unitDeps()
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
    service: createAutomationsService({ repo: d.repo, runner, conversation: d.conversation, clock: d.clock, logger }),
    runner,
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

  test('自定义规则：按规则算下一次；原样存盘保留规则，改了计划就清掉', () => {
    const { service, clock, db } = build()
    const anchorAt = clock.now()
    const created = service.create(
      draftOf({
        schedule: {
          cron: '0 9 * * *',
          at: null,
          timeZone: 'UTC',
          rule: { unit: 'minute', interval: 90, hour: 0, minute: 0, anchorAt },
        },
      }),
    )
    expect(created.nextRunAt).toBe(anchorAt + 90 * 60_000)
    expect(created.schedule.rule?.unit).toBe('minute')

    expect(created.schedule.cron).toBe('0 * * * *')
    const kept = service.update(created.id, {
      schedule: { cron: created.schedule.cron, at: null, timeZone: 'UTC' },
    })
    expect(kept.schedule.rule?.interval).toBe(90)

    const cleared = service.update(created.id, { schedule: { cron: '0 10 * * *', at: null, timeZone: 'UTC' } })
    expect(cleared.schedule.rule).toBeNull()
    expect(cleared.nextRunAt).not.toBeNull()
    db.close()
  })
})
