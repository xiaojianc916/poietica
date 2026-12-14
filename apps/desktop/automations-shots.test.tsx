import { expect, open, test } from 'nsh/test'

/*
 * 自动化页截图：列表（含模板画廊）与编辑器（设置 / 历史）各一张，浅色深色都拍。
 * 只验字节与关键几何，像素对拍靠人工看 `.artifacts/pixel/nsh-automations-*.png`。
 */

test('automations list screenshot', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })
  await app.waitUntil(() => app.layout('id:automation-template-docs-sync') !== null, { timeout: 5000 })

  /* 标题 30 号、说明 12 号：与 automations-surface 的排版一致。 */
  expect(app.texts()).toContain('自动化')
  const shot = await app.screenshot('.artifacts/pixel/nsh-automations-list.png')
  expect(shot.byteLength).toBeGreaterThan(0)

  await app.setColorScheme('dark')
  const dark = await app.screenshot('.artifacts/pixel/nsh-automations-list-dark.png')
  expect(dark.byteLength).toBeGreaterThan(0)
}, 60_000)

test('automations editor screenshot', async () => {
  const app = await open('./src/spikes/automations-app.tsx')
  await app.setViewport(1100, 900)
  await app.waitUntil(() => app.layout('id:automation-a1') !== null, { timeout: 10000 })

  await app.press('label:每日 CI 巡检的操作')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('编辑定时任务')), { timeout: 5000 })
  await app.press('text:编辑定时任务')
  await app.waitUntil(() => app.layout('id:automation-editor') !== null, { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('下一次：')), { timeout: 5000 })

  const shot = await app.screenshot('.artifacts/pixel/nsh-automations-editor.png')
  expect(shot.byteLength).toBeGreaterThan(0)

  await app.press('label:历史')
  await app.waitUntil(() => app.layout('id:automation-run-r1') !== null, { timeout: 5000 })
  const runs = await app.screenshot('.artifacts/pixel/nsh-automations-runs.png')
  expect(runs.byteLength).toBeGreaterThan(0)
}, 60_000)
