import { expect, open, test } from 'nsh/test'

/*
 * 对话内智能界面卡片（nsh 版）：运行中的参数流预览 → 定稿成真界面。
 * 外壳与 WebView 的重量级交互由真机验收（headless 开发宿主里 WebView 不跑页面脚本）；
 * 这里钉住卡片随行状态住进时间线、预览文案出现、定稿后不报错并留在屏上。
 */

async function launch() {
  const app = await open('./src/spikes/intelligent-ui-app.tsx')
  await app.setViewport(1280, 900)
  await app.waitUntil(() => app.layout('id:intelligent-ui') !== null, { timeout: 20000 })
  return app
}

test('intelligent-ui card previews while streaming and renders after success', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')
  expect(text()).toContain('正在生成界面「方案对比」')
  expect(app.layout('id:intelligent-ui')).not.toBeNull()

  await app.press('id:fixture-complete')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('done')), { timeout: 5000 })
  await app.waitUntil(() => !app.texts().some((entry) => entry.includes('正在生成界面')), { timeout: 5000 })
  expect(app.layout('id:intelligent-ui')).not.toBeNull()
}, 60_000)
