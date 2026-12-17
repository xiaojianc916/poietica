import { expect, open, test } from 'nsh/test'

test('help menu rows and actions', async () => {
  const app = await open('./src/spikes/help-menu-app.tsx')
  await app.setViewport(320, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('第一条对话')), { timeout: 10000 })

  await app.press('label:帮助')
  await app.waitUntil(() => app.texts().some((text) => text.includes('项目文档')), { timeout: 5000 })
  const opened = app.texts().join(' | ')
  expect(opened).toContain('项目文档')
  expect(opened).toContain('检查更新')
  expect(opened).toContain('GitHub')
  expect(opened).toContain('开发者工具')

  const shot = await app.screenshot('.artifacts/pixel/nsh-help-menu.png')
  expect(shot.byteLength).toBeGreaterThan(0)

  await app.press('text:项目文档')
  await app.waitUntil(
    () => app.texts().some((text) => text.includes('open https://github.com/xiaojianc916/poietica/tree/main/docs')),
    { timeout: 5000 },
  )

  await app.press('label:帮助')
  await app.waitUntil(() => app.texts().some((text) => text.includes('GitHub')), { timeout: 5000 })
  await app.press('text:GitHub')
  await app.waitUntil(
    () => app.texts().some((text) => text.includes('open https://github.com/xiaojianc916/poietica')),
    { timeout: 5000 },
  )

  await app.press('label:帮助')
  await app.waitUntil(() => app.texts().some((text) => text.includes('开发者工具')), { timeout: 5000 })
  await app.press('text:开发者工具')
  await app.waitUntil(() => app.texts().some((text) => text.includes('devtools')), { timeout: 5000 })
}, 60_000)

test('help menu check-update stays open and shows progress', async () => {
  const app = await open('./src/spikes/help-menu-app.tsx')
  await app.setViewport(320, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('第一条对话')), { timeout: 10000 })

  await app.press('label:帮助')
  await app.waitUntil(() => app.texts().some((text) => text.includes('检查更新')), { timeout: 5000 })
  await app.press('text:检查更新')
  await app.waitUntil(() => app.texts().some((text) => text.includes('check-update')), { timeout: 5000 })

  expect(app.texts().join(' | ')).toContain('GitHub')
  expect(app.texts().join(' | ')).toContain('项目文档')

  await app.press('text:变检查中')
  await app.press('label:帮助')
  await app.waitUntil(() => app.accessibility('label:正在检查更新') !== null, { timeout: 5000 })
  expect(app.accessibility('label:正在检查更新')?.disabled).not.toBe(true)

  await app.setColorScheme('dark')
  const shot = await app.screenshot('.artifacts/pixel/nsh-help-menu-checking-dark.png')
  expect(shot.byteLength).toBeGreaterThan(0)
}, 60_000)
