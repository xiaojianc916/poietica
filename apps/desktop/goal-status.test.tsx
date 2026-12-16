import { expect, open, test } from 'nsh/test'

/*
 * 输入卡上沿目标胶囊：active 状态、秒针、点开卡片、暂停/继续、失败红字与完成后退场。
 * 夹具在 src/spikes/goal-status-app.tsx：真实 ThreadSession + 假 Core，controls.get 带 goalSnapshot。
 */

async function launch() {
  const app = await open('./src/spikes/goal-status-app.tsx')
  await app.setViewport(1100, 760)
  await app.waitUntil(() => app.layout('id:goal-chip') !== null, { timeout: 20000 })
  return app
}

test('goal chip shows objective and elapsed, opens card and pauses/resumes', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')

  expect(text()).toContain('完成设置页迁移')
  expect(text()).toContain('已运行 1分 5秒')
  expect(app.layout('id:goal-chip')?.height).toBe(32)

  /* 秒针只对 active 目标走。 */
  await app.waitUntil(() => text().includes('已运行 1分 6秒'), { timeout: 4000 })

  await app.press('id:goal-chip')
  await app.waitUntil(() => app.layout('id:goal-card') !== null, { timeout: 5000 })
  expect(text()).toContain('完成设置页迁移')
  expect(text()).toContain('暂停')

  await app.press('id:goal-action-pause')
  await app.waitUntil(() => text().includes('已暂停'), { timeout: 5000 })
  expect(text()).toContain('controls.pauseGoal')
  expect(app.layout('id:goal-action-resume')).not.toBeNull()

  await app.press('id:goal-action-resume')
  await app.waitUntil(() => text().includes('已运行'), { timeout: 5000 })
  expect(text()).toContain('controls.resumeGoal')
  expect(app.layout('id:goal-action-pause')).not.toBeNull()
}, 60_000)

test('goal pause failure shows the error and keeps the card usable', async () => {
  const app = await launch()

  await app.press('id:goal-fail-next')
  await app.press('id:goal-chip')
  await app.waitUntil(() => app.layout('id:goal-card') !== null, { timeout: 5000 })

  await app.press('id:goal-action-pause')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('引擎忙')), { timeout: 5000 })
  expect(app.layout('id:goal-action-pause')).not.toBeNull()

  /* 错误之后仍可再次暂停（错误不卡住按钮）。 */
  await app.press('id:goal-action-pause')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('已暂停')), { timeout: 5000 })
}, 60_000)

test('completed goal hides the chip', async () => {
  const app = await launch()
  await app.press('id:goal-complete')
  await app.waitUntil(() => app.layout('id:goal-chip') === null, { timeout: 5000 })
  expect(app.texts().join(' | ')).not.toContain('完成设置页迁移')
}, 60_000)
