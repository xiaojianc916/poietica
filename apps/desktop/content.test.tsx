import { expect, open, test } from 'nsh/test'

test('content spike', async () => {
  const app = await open('./src/spikes/content-app.tsx')
  const texts = app.texts()
  expect(texts.some((text) => text.includes('@poietica'))).toBe(true)
  expect(texts).toContain('正文标题')
  expect(texts).toContain('deepseek')
  expect(texts).toContain('流式未闭合：正在加粗')

  await app.dropFiles('id:drop-zone', ['file:///C:/Windows/win.ini'])
  expect(app.texts().some((text) => text.includes('win.ini'))).toBe(true)

  const png = await app.screenshot('.artifacts/pixel/nsh-content.png')
  expect(png.byteLength).toBeGreaterThan(0)
})
