import { expect, open, test } from 'nsh/test'

test('primitives spike', async () => {
  const app = await open('./src/spikes/primitives-app.tsx')
  expect(app.texts()).toContain('默认')

  await app.press('text:菜单触发器')
  await app.waitFor('text:第一项')
  await app.press('text:第一项')
  expect(app.texts()).toContain('first')

  await app.press('id:dialog-open')
  await app.waitFor('id:dialog')
  expect(app.texts()).toContain('对话框标题')
  await app.press('text:取消')

  const png = await app.screenshot('.artifacts/pixel/nsh-primitives.png')
  expect(png.byteLength).toBeGreaterThan(0)
})
