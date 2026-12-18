import { expect, open, test } from 'nsh/test'

test('mascot is a button that answers press and hover', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.layout('id:mascot') !== null, { timeout: 40_000 })
  expect(app.layout('id:mascot')).toMatchObject({ width: 144, height: 144 })
  const node = app.accessibility('id:mascot')
  expect(node?.role).toBe('button')
  expect(node?.label).toBe('球球吉祥物，点击旋转')
  await app.press('id:mascot')
  await app.hover('id:mascot')
}, 120_000)
