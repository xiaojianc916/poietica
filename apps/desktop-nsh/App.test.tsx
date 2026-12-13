import { expect, open, test } from 'nsh/test'

/*
 * M0/S2–S3：外壳几何与截图链路。
 * 真实窗口目标（--target windows）才能产出 PNG；headless 只校验布局与文本。
 */

test('shell geometry', async () => {
  const app = await open('./App.tsx')

  expect(app.texts()).toContain('Poietica')
  expect(app.layout('id:chrome')).toMatchObject({ height: 36 })
  expect(app.layout('id:sidebar')).toMatchObject({ width: 280 })
  expect(app.layout('id:window-minimize')).toMatchObject({ width: 44, height: 36 })
  expect(app.layout('id:window-close')).toMatchObject({ width: 48, height: 36 })
})

test('shell screenshot', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  expect(app.texts()).toContain('令牌画廊 · M0 几何核对 B')
  const png = await app.screenshot('.artifacts/pixel/nsh-shell-light.png')
  expect(png.byteLength).toBeGreaterThan(0)
})

test('shell dark screenshot', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  await app.setColorScheme('dark')
  const png = await app.screenshot('.artifacts/pixel/nsh-shell-dark.png')
  expect(png.byteLength).toBeGreaterThan(0)
})
