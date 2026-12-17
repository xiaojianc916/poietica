import { expect, open, test } from 'nsh/test'

test('storage page matches the original ledger, ruler and actions', async () => {
  const app = await open('./src/spikes/settings-app.tsx')
  await app.setViewport(900, 900)
  await app.press('id:fixture-storage')
  await app.waitUntil(() => app.texts().some((text) => text.includes('总占用')), { timeout: 5000 })

  const texts = app.texts()
  expect(texts).toContain('19.5\u00A0MB')
  expect(texts).toContain('聊天')
  expect(texts).toContain('Agent 数据')
  expect(texts).toContain('日志')
  expect(texts).toContain('浏览器缓存')
  expect(texts).not.toContain('内置工具')
  expect(texts.some((text) => text.includes('还没有占用的数据。'))).toBe(false)
  expect(texts.some((text) => text.includes('总占用 · 上次测量'))).toBe(true)

  const total = app.spanStyle('text:19.5\u00A0MB')
  expect(total.fontSize).toBe(28)
  expect(total.fontWeight).toBe(640)
  expect(Math.round((total.lineHeight ?? 0) * 10) / 10).toBe(30.8)
  expect(Math.round(total.letterSpacing * 100) / 100).toBe(-0.28)

  const metaText = texts.find((text) => text.startsWith('总占用 · 上次测量')) ?? ''
  const meta = app.spanStyle(`text:${metaText}`)
  expect(meta.fontSize).toBe(12)
  expect(meta.lineHeight).toBe(18)

  const label = app.spanStyle('text:聊天')
  expect(label.fontSize).toBe(12.5)
  expect(app.spanStyle(`text:6\u00A0MB`).fontSize).toBe(13)
  expect(app.spanStyle('text:61.5%').fontSize).toBe(12)

  const ruler = app.layout('id:storage-ruler')
  expect(ruler?.height).toBe(6)
  const segments = [0, 1, 2, 3].map((index) => app.layout(`id:storage-segment-${String(index)}`))
  for (const segment of segments) expect(segment?.height).toBe(6)
  expect((segments[0]?.width ?? 0) > (segments[1]?.width ?? 0)).toBe(true)
  expect((segments[1]?.width ?? 0) > (segments[2]?.width ?? 0)).toBe(true)
  expect((segments[2]?.width ?? 0) > (segments[3]?.width ?? 0)).toBe(true)

  await app.press('text:清除缓存')
  await app.waitUntil(() => app.texts().some((text) => text === 'cache'), { timeout: 5000 })

  await app.press('text:删除数据')
  await app.waitUntil(() => app.texts().some((text) => text.includes('清除内置浏览器数据？')), { timeout: 5000 })
  await app.press('id:confirm-accept')
  await app.waitUntil(() => app.texts().some((text) => text === 'browser'), { timeout: 5000 })

  await app.press('text:清理日志')
  await app.waitUntil(() => app.texts().some((text) => text === 'logs'), { timeout: 5000 })

  await app.press('id:fixture-storage-empty')
  await app.press('id:storage-remeasure')
  await app.waitUntil(() => app.texts().some((text) => text.includes('还没有占用的数据。')), { timeout: 5000 })
  expect(app.texts()).toContain('0\u00A0B')
  expect(app.layout('id:storage-ruler')).toBeNull()
}, 60_000)
