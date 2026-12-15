import { expect, open, test } from 'nsh/test'

test('browser tabs keep independent address drafts across switches and unmounts', async () => {
  const app = await open('./src/spikes/browser-live-app.tsx')
  await app.setViewport(900, 620)
  await app.waitUntil(() => app.layout('id:browser-page') !== null, { timeout: 10000 })
  await app.waitUntil(() => app.layout('id:browser-tab-browser-1') !== null, { timeout: 10000 })
  expect(app.value('id:browser-address')).toBe('')

  await app.press('id:browser-new')
  await app.waitUntil(() => app.layout('id:browser-tab-browser-2') !== null, { timeout: 5000 })
  expect(app.layout('id:browser-tab-browser-1')).not.toBeNull()
  await app.type('id:browser-address', 'sample.org')
  expect(app.value('id:browser-address')).toBe('sample.org')

  /* 切回第一枚：地址草稿是它自己的空串；再回第二枚，草稿还在。 */
  await app.press('id:browser-tab-browser-1')
  await app.waitUntil(() => app.value('id:browser-address') === '', { timeout: 5000 })
  await app.press('id:browser-tab-browser-2')
  await app.waitUntil(() => app.value('id:browser-address') === 'sample.org', { timeout: 5000 })

  /* 等价于切走右坞格：整块卸掉再挂回，两枚标签与当前草稿都由运行时保住。 */
  await app.press('id:browser-toggle-panel')
  await app.waitUntil(() => app.layout('id:browser-hidden') !== null, { timeout: 5000 })
  expect(app.layout('id:browser-tab-browser-2')).toBeNull()
  await app.press('id:browser-toggle-panel')
  await app.waitUntil(() => app.layout('id:browser-tab-browser-2') !== null, { timeout: 5000 })
  expect(app.layout('id:browser-tab-browser-1')).not.toBeNull()
  await app.waitUntil(() => app.value('id:browser-address') === 'sample.org', { timeout: 5000 })

  /* 聚焦命令的请求没落到具体控件：直接发全局键盘，只有地址栏真有焦点才会收到字。 */
  await app.press('id:browser-request-focus')
  await app.wait(150)
  await app.keyboard.press('x')
  await app.waitUntil(() => (app.value('id:browser-address') ?? '').includes('x'), { timeout: 5000 })

  await app.press('id:browser-close-browser-2')
  await app.waitUntil(() => app.layout('id:browser-tab-browser-2') === null, { timeout: 5000 })
  expect(app.layout('id:browser-tab-browser-1')).not.toBeNull()
  expect(app.value('id:browser-address')).toBe('')
}, 60_000)
