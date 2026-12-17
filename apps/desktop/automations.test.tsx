import { expect, open, test } from 'nsh/test'

/*
 * 自动化页：列表（筛选 / 卡片 / 保持唤醒 / 模板）、编辑（面包屑 / 调度 / 运行方式 / 历史）、删除确认。
 * 夹具在 src/spikes/automations-app.tsx：两条任务，a1 周期、a2 一次性且已暂停。
 */

test('automations list', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

  expect(app.texts()).toContain('自动化')
  expect(app.texts().some((text) => text.includes('按计划运行任务'))).toBe(true)
  expect(app.layout('id:automation-a2')).not.toBeNull()

  /* 卡片上的计划行：a1 走「下次运行」，a2 是一次性且已暂停。 */
  const text = app.texts().join(' | ')
  expect(text).toContain('每工作日 09:00 · 下次运行 ')
  expect(text).toContain('一次 · ')
  expect(text).toContain('已运行 2')

  /* 筛选：「已完成」只剩 a1（r1 是 succeeded，最新的那条），「失败」两条都不在。 */
  await app.press('label:已完成')
  await app.waitUntil(() => app.layout('id:automation-a2') === null, { timeout: 5000 })
  expect(app.layout('id:automation-a1')).not.toBeNull()
  await app.press('label:失败')
  await app.waitUntil(() => app.layout('id:automation-a1') === null, { timeout: 5000 })
  expect(app.texts()).toContain('这个筛选下没有任务')
  await app.press('label:全部')
  await app.waitUntil(() => app.layout('id:automation-a2') !== null, { timeout: 5000 })

  /* 保持唤醒行：开关切得动。 */
  await app.press('id:automation-keep-awake-switch')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('运行会话时保持电脑唤醒')), { timeout: 5000 })

  /* 模板画廊四张。 */
  expect(app.layout('id:automation-template-morning-briefing')).not.toBeNull()
  expect(app.layout('id:automation-template-docs-sync')).not.toBeNull()
}, 60_000)

test('automation menu runs now', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

  /* 菜单触发器在 Menu 自己的可按下外壳里，按 accessibilityLabel 找（testID 落在内层 View 上）。 */
  await app.press('label:每日 CI 巡检的操作')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('立即运行')), { timeout: 5000 })
  await app.press('text:立即运行')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('run:a1')), { timeout: 5000 })
}, 60_000)

test('automation create and editor', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

  await app.press('id:automation-create-button')
  await app.waitUntil(() => app.layout('id:automation-editor') !== null, { timeout: 5000 })
  expect(app.texts()).toContain('新建定时任务')

  /* 调度栏：默认「添加计划」，点开选「每天」。 */
  await app.press('id:automation-schedule-add')
  await app.waitUntil(() => app.layout('id:automation-schedule-kind-daily') !== null, { timeout: 5000 })
  await app.press('id:automation-schedule-kind-daily')
  await app.waitUntil(() => app.layout('id:automation-schedule-time-trigger') !== null, { timeout: 5000 })
  expect(app.texts().some((entry) => entry.includes('每天'))).toBe(true)

  /* 标题与指令都填上，创建钮才可用。 */
  await app.type('id:automation-title', '巡检任务')
  await app.waitUntil(() => app.value('id:automation-title') === '巡检任务', { timeout: 5000 })

  /* 运行方式：切到「续用同一条对话」。 */
  await app.press('label:续用同一条对话')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('首次运行新建对话')), { timeout: 5000 })
}, 60_000)

test('automation edit opens existing', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

  await app.press('label:每日 CI 巡检的操作')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('编辑定时任务')), { timeout: 5000 })
  await app.press('text:编辑定时任务')
  await app.waitUntil(() => app.layout('id:automation-editor') !== null, { timeout: 5000 })
  expect(app.texts()).toContain('编辑定时任务')

  /* 历史面：a1 有两条运行记录。 */
  await app.press('label:历史')
  await app.waitUntil(() => app.layout('id:automation-run-r1') !== null, { timeout: 5000 })
  expect(app.layout('id:automation-run-r2')).not.toBeNull()

  /* 删除：确认框 → 删掉后回列表。 */
  await app.press('label:设置')
  await app.waitUntil(() => app.layout('id:automation-save') !== null, { timeout: 5000 })
  await app.press('label:更多操作')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('删除')), { timeout: 5000 })
  await app.press('text:删除')
  await app.waitUntil(() => app.layout('id:automation-delete-dialog') !== null, { timeout: 5000 })
  await app.press('id:confirm-accept')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('a1')), { timeout: 5000 })
}, 60_000)

test('automation prefill request opens the editor', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

  await app.press('id:fixture-request')
  await app.waitUntil(() => app.layout('id:automation-editor') !== null, { timeout: 5000 })
  await app.waitUntil(() => app.value('id:automation-title') === '从对话预填', { timeout: 5000 })
  expect(app.texts()).toContain('新建定时任务')
}, 60_000)

test('automation open-existing request opens that task in the editor', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

  await app.press('id:fixture-open-existing')
  await app.waitUntil(() => app.layout('id:automation-editor') !== null, { timeout: 5000 })
  await app.waitUntil(() => app.value('id:automation-title') === '每日 CI 巡检', { timeout: 5000 })
  expect(app.texts()).toContain('编辑定时任务')
}, 60_000)

test('automation one-time schedule opens calendar and time pickers', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

  await app.press('id:automation-create-button')
  await app.waitUntil(() => app.layout('id:automation-editor') !== null, { timeout: 5000 })
  await app.press('id:automation-schedule-add')
  await app.waitUntil(() => app.layout('id:automation-schedule-kind-once') !== null, { timeout: 5000 })
  await app.press('id:automation-schedule-kind-once')
  await app.waitUntil(() => app.layout('id:automation-schedule-once') !== null, { timeout: 5000 })

  await app.press('id:automation-schedule-once')
  await app.waitUntil(() => app.layout('id:automation-schedule-day-15') !== null, { timeout: 5000 })
  await app.press('id:automation-schedule-day-15')
  await app.waitUntil(() => app.texts().some((text) => text.includes('-15 ')), { timeout: 5000 })

  await app.press('id:automation-schedule-once-time')
  await app.waitUntil(() => app.layout('id:automation-schedule-once-time-hour-10') !== null, { timeout: 5000 })
  await app.press('id:automation-schedule-once-time-hour-10')
  await app.waitUntil(() => app.layout('id:automation-schedule-once-time-minute-30') !== null, { timeout: 5000 })
  await app.press('id:automation-schedule-once-time-minute-30')
  await app.waitUntil(() => app.texts().some((text) => text.includes('-15 10:30')), { timeout: 5000 })
}, 60_000)
