import { expect, open, test } from 'nsh/test'

/*
 * 用量页：概览六格、热力图、每日 Token 趋势折线（图例 / 日期轴 / 悬停气泡），以及切 30 天窗口。
 */

function dateLabels(): readonly string[] {
  const labels: string[] = []
  for (let offset = -6; offset <= 0; offset += 1) {
    const now = new Date()
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    labels.push(`${String(date.getMonth() + 1)}/${String(date.getDate())}`)
  }
  return labels
}

test('usage page trend chart and overview', async () => {
  const app = await open('./src/spikes/usage-app.tsx')
  await app.setViewport(800, 900)
  await app.setColorScheme('dark')

  await app.waitUntil(() => app.texts().some((text) => text.includes('DeepSeek-V4.1-Flash')), { timeout: 10000 })
  const texts = app.texts().join(' | ')
  expect(texts).toContain('概览')
  expect(texts).toContain('TOKEN 热力图 · 最近 26 周')
  expect(texts).toContain('每日 TOKEN 趋势图')
  expect(texts).toContain('795.0K')
  expect(texts).toContain('最常用模型')
  expect(texts).toContain('对话数')
  expect(texts).not.toContain('这一段还没有按模型的账。')
  for (const label of dateLabels()) {
    expect(app.texts()).toContain(label)
  }
  expect(app.layout('id:usage-trend-plot')).not.toBeNull()

  const shot = await app.screenshot('.artifacts/pixel/nsh-usage-dark.png')
  expect(shot.byteLength).toBeGreaterThan(0)

  /* 悬停中间一天：出现数值气泡（当天 320.0K token）。 */
  await app.hover('id:usage-trend-plot')
  await app.waitUntil(() => app.texts().some((text) => text.includes('320.0K token')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('DeepSeek-V4.1-Flash')
  const hoverShot = await app.screenshot('.artifacts/pixel/nsh-usage-hover.png')
  expect(hoverShot.byteLength).toBeGreaterThan(0)

  /* 切 30 天：界面保留窗口值并重新请求。 */
  const before = app.texts().find((text) => text.includes('..')) ?? ''
  await app.press('id:usage-window-30')
  await app.waitUntil(() => (app.texts().find((text) => text.includes('..')) ?? '') !== before, { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('连续天数')
}, 60_000)
