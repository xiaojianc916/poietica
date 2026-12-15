import { expect, open, test } from 'nsh/test'

test('a focus request puts keyboard focus into the composer editor', async () => {
  const app = await open('./src/spikes/composer-focus-app.tsx')
  await app.setViewport(820, 360)
  await app.waitUntil(() => app.layout('id:composer-editor') !== null, { timeout: 10000 })
  expect(app.texts()).not.toContain('hi')
  await app.press('id:composer-focus-request')
  await app.wait(200)
  await app.keyboard.press('h')
  await app.keyboard.press('i')
  /* 键盘事件没有发到具体控件：只有聚焦请求真的把焦点交给编辑器，字才会落进正文。 */
  await app.waitUntil(() => app.texts().includes('hi'), { timeout: 5000 })
}, 60_000)
