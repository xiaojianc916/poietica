import { expect, open, test } from 'nsh/test'

/*
 * 浏览器元素拾取：工具栏两态、空白页禁用、运行时只认当前租约 token、过期消息不改变拾取态、提交后清拾取态。
 */

test('browser pick toolbar toggles and rejects stale picker tokens', async () => {
  const app = await open('./src/spikes/browser-pick-app.tsx')
  await app.setViewport(900, 620)
  await app.waitUntil(() => app.layout('id:browser-page') !== null, { timeout: 10000 })
  await app.waitUntil(() => app.layout('id:browser-tab-browser-1') !== null, { timeout: 10000 })

  /* 空白标签不能拾取：拾取钮禁用。 */
  expect(app.accessibility('label:选择网页元素')?.disabled).toBe(true)

  await app.press('id:pick-nav')
  await app.waitUntil(() => app.accessibility('label:选择网页元素')?.disabled === false, { timeout: 10000 })

  await app.press('id:browser-pick')
  await app.waitUntil(() => app.texts().some((text) => text.includes('picking=browser-1')), { timeout: 5000 })
  expect(app.accessibility('label:关闭元素选择')?.pressed).toBe('true')

  /* 过期 token 的消息不能收下，也不能清掉拾取态。 */
  await app.press('id:pick-stale')
  await app.wait(120)
  expect(app.texts().some((text) => text.includes('picking=browser-1'))).toBe(true)
  expect(app.texts().some((text) => text.includes('attach|button|看一下|report'))).toBe(false)

  /* 正确 token 的消息：拾取态清掉，结果交回 onPickElement。 */
  await app.press('id:pick-submit')
  await app.waitUntil(() => app.texts().some((text) => text.includes('attach|button|看一下|report')), { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('picking=-')), { timeout: 5000 })
  expect(app.accessibility('label:选择网页元素')?.disabled).toBe(false)

  /* 再开一次后按同一按钮取消：拾取态收掉，不产生第二份结果。 */
  await app.press('id:browser-pick')
  await app.waitUntil(() => app.texts().some((text) => text.includes('picking=browser-1')), { timeout: 5000 })
  await app.press('id:browser-pick')
  await app.waitUntil(() => app.texts().some((text) => text.includes('picking=-')), { timeout: 5000 })
  const picks = app.texts().filter((text) => text.includes('attach|button|看一下|report'))
  expect(picks).toHaveLength(1)
}, 60_000)
