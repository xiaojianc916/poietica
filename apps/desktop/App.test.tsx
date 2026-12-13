import { expect, open, test } from 'nsh/test'

/*
 * M2：真实外壳与入口页。真实窗口目标才能产出 PNG；headless 只校验布局与文本。
 */

test('shell geometry', async () => {
  const app = await open('./App.tsx')

  expect(app.texts()).toContain('新建对话')
  expect(app.texts()).toContain('项目')
  expect(app.layout('id:chrome')).toMatchObject({ height: 36 })
  expect(app.layout('id:sidebar')).toMatchObject({ width: 280 })
  expect(app.layout('id:window-minimize')).toMatchObject({ width: 44, height: 36 })
  expect(app.layout('id:window-close')).toMatchObject({ width: 48, height: 36 })
})

test('home screenshot', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('还没有配置任何模型服务商')), {
    timeout: 40000,
  })
  const png = await app.screenshot('.artifacts/pixel/nsh-home-light.png')
  expect(png.byteLength).toBeGreaterThan(0)
})

test('home dark screenshot', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  await app.setColorScheme('dark')
  await app.wait(300)
  await app.waitUntil(() => app.texts().some((text) => text.includes('还没有配置任何模型服务商')), {
    timeout: 40000,
  })
  const png = await app.screenshot('.artifacts/pixel/nsh-home-dark.png')
  expect(png.byteLength).toBeGreaterThan(0)
})
