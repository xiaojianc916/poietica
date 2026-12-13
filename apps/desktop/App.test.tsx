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

test('feature pages navigate', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('还没有配置任何模型服务商')), {
    timeout: 40000,
  })

  await app.press('label:选择项目')
  await app.waitUntil(() => app.texts().some((text) => text.includes('添加项目…')), { timeout: 5000 })
  await app.keyboard.press('Escape')

  await app.press('id:nav-models')
  await app.waitUntil(() => app.texts().some((text) => text.includes('服务商')), { timeout: 10000 })
  expect(app.layout('id:models-page')).not.toBeNull()

  await app.press('label:设置')
  await app.waitUntil(() => app.texts().some((text) => text.includes('外观')), { timeout: 10000 })
  expect(app.layout('id:settings-page')).not.toBeNull()

  await app.press('id:nav-files')
  await app.waitUntil(
    () => app.layout('id:files-page') !== null || app.texts().some((text) => text.includes('先添加一个项目')),
    { timeout: 10000 },
  )

  await app.press('id:nav-usage')
  await app.waitUntil(() => app.texts().some((text) => text.includes('概览')), { timeout: 10000 })
  expect(app.layout('id:usage-page')).not.toBeNull()

  await app.press('id:nav-automations')
  await app.waitUntil(() => app.layout('id:automations-page') !== null, { timeout: 10000 })

  await app.press('id:nav-review')
  await app.waitUntil(
    () => app.layout('id:review-page') !== null || app.texts().some((text) => text.includes('先添加一个项目')),
    { timeout: 10000 },
  )

  await app.press('label:添加项目')
  await app.waitUntil(() => app.texts().some((text) => text.includes('输入项目文件夹的绝对路径')), { timeout: 5000 })
}, 120_000)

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
