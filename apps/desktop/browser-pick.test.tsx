import { expect, open, test } from 'nsh/test'

test('browser pick toolbar toggles and rejects stale picker tokens', async () => {
  const app = await open('./src/spikes/browser-pick-app.tsx')
  await app.setViewport(900, 620)
  await app.waitUntil(() => app.layout('id:browser-page') !== null, { timeout: 10000 })

  expect(app.accessibility('label:选择网页元素')?.disabled).toBe(true)

  await app.press('id:pick-nav')
  await app.waitUntil(() => app.accessibility('label:选择网页元素')?.disabled === false, { timeout: 10000 })

  await app.press('id:browser-pick')
  await app.waitUntil(() => app.texts().some((text) => text.includes('picking=browser-1')), { timeout: 5000 })
  expect(app.accessibility('label:关闭元素选择')?.pressed).toBe('true')

  await app.press('id:pick-stale')
  await app.wait(120)
  expect(app.texts().some((text) => text.includes('picking=browser-1'))).toBe(true)
  expect(app.texts().some((text) => text.includes('attach|button|看一下|report'))).toBe(false)

  await app.press('id:pick-submit')
  await app.waitUntil(() => app.texts().some((text) => text.includes('attach|button|看一下|report')), { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('picking=-')), { timeout: 5000 })
  expect(app.accessibility('label:选择网页元素')?.disabled).toBe(false)

  await app.press('id:browser-pick')
  await app.waitUntil(() => app.texts().some((text) => text.includes('picking=browser-1')), { timeout: 5000 })
  await app.press('id:browser-pick')
  await app.waitUntil(() => app.texts().some((text) => text.includes('picking=-')), { timeout: 5000 })
  const picks = app.texts().filter((text) => text.includes('attach|button|看一下|report'))
  expect(picks).toHaveLength(1)
}, 60_000)
