import { expect, open, test } from 'nsh/test'

test('automations list', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

  expect(app.texts()).toContain('自动化')
  expect(app.texts().some((text) => text.includes('按计划运行任务'))).toBe(true)
  expect(app.layout('id:automation-a2')).not.toBeNull()

  const text = app.texts().join(' | ')
  expect(text).toContain('每工作日 09:00 · 下次运行 ')
  expect(text).toContain('一次 · ')
  expect(text).toContain('已运行 2')

  await app.press('label:已完成')
  await app.waitUntil(() => app.layout('id:automation-a2') === null, { timeout: 5000 })
  expect(app.layout('id:automation-a1')).not.toBeNull()
  await app.press('label:失败')
  await app.waitUntil(() => app.layout('id:automation-a1') === null, { timeout: 5000 })
  expect(app.texts()).toContain('这个筛选下没有任务')
  await app.press('label:全部')
  await app.waitUntil(() => app.layout('id:automation-a2') !== null, { timeout: 5000 })

  await app.press('id:automation-keep-awake-switch')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('运行会话时保持电脑唤醒')), { timeout: 5000 })

  expect(app.layout('id:automation-template-morning-briefing')).not.toBeNull()
  expect(app.layout('id:automation-template-docs-sync')).not.toBeNull()
}, 60_000)

test('automation menu runs now', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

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

  await app.press('id:automation-schedule-add')
  await app.waitUntil(() => app.layout('id:automation-schedule-kind-daily') !== null, { timeout: 5000 })
  await app.press('id:automation-schedule-kind-daily')
  await app.waitUntil(() => app.layout('id:automation-schedule-time-trigger') !== null, { timeout: 5000 })
  expect(app.texts().some((entry) => entry.includes('每天'))).toBe(true)

  await app.type('id:automation-title', '巡检任务')
  await app.waitUntil(() => app.value('id:automation-title') === '巡检任务', { timeout: 5000 })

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

  await app.press('label:历史')
  await app.waitUntil(() => app.layout('id:automation-run-r1') !== null, { timeout: 5000 })
  expect(app.layout('id:automation-run-r2')).not.toBeNull()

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
