import { expect, open, test } from 'nsh/test'

test('text spike screenshot', async () => {
  const app = await open('./src/spikes/text-app.tsx')
  await app.setViewport(1280, 800)
  for (let index = 0; index < 8; index += 1) {
    const text = index === 5 || index === 6 ? 'Poietica Semibold' : '令牌画廊'
    console.log(index, JSON.stringify(app.spanStyle(`id:text-row-${index} >> text:${text}`)))
  }
  const png = await app.screenshot('.artifacts/pixel/nsh-text.png')
  expect(png.byteLength).toBeGreaterThan(0)
})
