import { expect, open, test } from 'nsh/test'

test('font spike screenshot', async () => {
  const app = await open('./src/spikes/font-app.tsx')
  await app.setViewport(1280, 800)
  const png = await app.screenshot('.artifacts/pixel/nsh-font.png')
  expect(png.byteLength).toBeGreaterThan(0)
})
