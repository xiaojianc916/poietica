import { describe, expect, test } from 'bun:test'
import { AppError } from '@poietica/foundation'
import { buildCore, fullDraft, stubWorkspaces, testWorkspace } from './helpers'

const HOUR = 3_600_000

function codeOf(fn: () => unknown): string | null {
  try {
    fn()
    return null
  } catch (e) {
    return e instanceof AppError ? e.code : String(e)
  }
}

describe('R-14 契约与数据模型', () => {
  test('D3 一次性计划：nextRunAt 就是那个时刻；时间已过 / 与 cron 同时给 → invalid_schedule', () => {
    const { service, clock, db } = buildCore()
    const at = clock.now() + 2 * HOUR
    const once = service.create(fullDraft({ schedule: { cron: null, at, timeZone: 'UTC' } }))
    expect(once.nextRunAt).toBe(at)
    expect(once.issue).toBeNull()
    expect(service.previewSchedule(once.schedule, 5).times).toEqual([at])
    expect(
      codeOf(() => service.create(fullDraft({ schedule: { cron: null, at: clock.now() - 1, timeZone: 'UTC' } }))),
    ).toBe('automations.invalid_schedule')
    expect(codeOf(() => service.create(fullDraft({ schedule: { cron: '0 9 * * *', at, timeZone: 'UTC' } })))).toBe(
      'automations.invalid_schedule',
    )
    db.close()
  })

  test('D7 续用：记着的对话不存在 / 不在任务的工作区 → invalid_thread', () => {
    const { service, conversation, db } = buildCore({
      workspaces: stubWorkspaces([testWorkspace('ws1'), testWorkspace('ws2', 'D:/ws2')]),
    })
    const other = conversation.createThread({
      workspaceId: 'ws2',
      title: 'x',
      origin: 'user',
      posture: 'auto-edit',
      model: null,
      thinking: null,
    })
    expect(codeOf(() => service.create(fullDraft({ threadMode: 'continue', threadId: 'nope' })))).toBe(
      'automations.invalid_thread',
    )
    expect(codeOf(() => service.create(fullDraft({ threadMode: 'continue', threadId: other.id })))).toBe(
      'automations.invalid_thread',
    )
    db.close()
  })

  test('D9 cron 与自定义间隔同时存在 → invalid_schedule，预览返回 conflict', () => {
    const { service, clock, db } = buildCore()
    const schedule = {
      cron: '0 9 * * *',
      at: null,
      timeZone: 'UTC',
      rule: { unit: 'minute' as const, interval: 30, hour: 0, minute: 0, anchorAt: clock.now() },
    }
    expect(codeOf(() => service.create(fullDraft({ schedule })))).toBe('automations.invalid_schedule')
    expect(service.previewSchedule(schedule, 3)).toEqual({ times: [], problem: 'conflict' })
    db.close()
  })

  test('D8 换工作区而没指定续用哪条：原来的续用对话作废（下次运行新建）', () => {
    const { service, conversation, db } = buildCore({
      workspaces: stubWorkspaces([testWorkspace('ws1'), testWorkspace('ws2', 'D:/ws2')]),
    })
    const t = conversation.createThread({
      workspaceId: 'ws1',
      title: 'x',
      origin: 'user',
      posture: 'auto-edit',
      model: null,
      thinking: null,
    })
    const a = service.create(fullDraft({ threadMode: 'continue', threadId: t.id }))
    expect(a.threadId).toBe(t.id)
    const moved = service.update(a.id, { workspaceId: 'ws2' })
    expect(moved.threadMode).toBe('continue')
    expect(moved.threadId).toBeNull()
    db.close()
  })
})
