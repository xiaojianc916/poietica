import { expect, open, test } from 'nsh/test'

test('icon spike screenshot', async () => {
  const app = await open('./src/spikes/icon-app.tsx')
  await app.setViewport(900, 900)
  const png = await app.screenshot('.artifacts/pixel/nsh-icon.png')
  expect(png.byteLength).toBeGreaterThan(0)
})
