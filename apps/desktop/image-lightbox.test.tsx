import { expect, open, test } from 'nsh/test'

/* 图片灯箱：多图计数与翻页按钮、当前图禁用端点、缩放按钮与倍率、键盘翻页、背景点击与 Esc 关闭。 */

test('lightbox pages between images, zooms and closes', async () => {
  const app = await open('./src/spikes/image-lightbox-app.tsx')
  await app.setViewport(900, 700)
  await app.waitUntil(() => app.layout('id:image-lightbox') !== null, { timeout: 5000 })
  await app.waitUntil(() => app.accessibility('id:image-lightbox')?.value === '100%', { timeout: 5000 })

  expect(app.texts()).toContain('1 / 3')
  expect(app.layout('id:image-lightbox-counter')).not.toBeNull()
  expect(app.layout('id:image-lightbox-zoom-in')).not.toBeNull()
  expect(app.layout('id:image-lightbox-zoom-out')).not.toBeNull()
  expect(app.layout('id:image-lightbox-close')).not.toBeNull()
  expect(app.accessibility('id:image-lightbox-prev')?.disabled).toBe(true)
  expect(app.accessibility('id:image-lightbox-next')?.disabled).toBe(false)
  expect(app.accessibility('id:image-lightbox-zoom-out')?.disabled).toBe(true)

  await app.press('id:image-lightbox-next')
  await app.waitUntil(() => app.texts().includes('2 / 3'), { timeout: 5000 })
  await app.waitUntil(() => app.accessibility('id:image-lightbox')?.value === '100%', { timeout: 5000 })
  expect(app.accessibility('id:image-lightbox-prev')?.disabled).toBe(false)
  expect(app.accessibility('id:image-lightbox-next')?.disabled).toBe(false)

  await app.keyboard.press('ArrowRight')
  await app.waitUntil(() => app.texts().includes('3 / 3'), { timeout: 5000 })
  expect(app.accessibility('id:image-lightbox-next')?.disabled).toBe(true)
  await app.keyboard.press('ArrowLeft')
  await app.waitUntil(() => app.texts().includes('2 / 3'), { timeout: 5000 })

  await app.press('id:image-lightbox-zoom-in')
  await app.waitUntil(() => app.accessibility('id:image-lightbox')?.value === '200%', { timeout: 5000 })
  expect(app.accessibility('id:image-lightbox-zoom-out')?.disabled).toBe(false)
  await app.press('id:image-lightbox-zoom-in')
  await app.waitUntil(() => app.accessibility('id:image-lightbox')?.value === '400%', { timeout: 5000 })
  expect(app.accessibility('id:image-lightbox-zoom-in')?.disabled).toBe(true)
  await app.keyboard.press('-')
  await app.waitUntil(() => app.accessibility('id:image-lightbox')?.value === '200%', { timeout: 5000 })
  await app.press('id:image-lightbox-zoom-out')
  await app.waitUntil(() => app.accessibility('id:image-lightbox')?.value === '100%', { timeout: 5000 })

  await app.press('id:image-lightbox-close')
  await app.waitUntil(() => app.layout('id:image-lightbox') === null, { timeout: 5000 })
  expect(app.texts().some((text) => text.includes('open=no'))).toBe(true)
}, 60_000)

test('lightbox closes on backdrop press and Escape', async () => {
  const first = await open('./src/spikes/image-lightbox-app.tsx')
  await first.setViewport(900, 700)
  await first.waitUntil(() => first.layout('id:image-lightbox') !== null, { timeout: 5000 })
  await first.press('id:image-lightbox-press', { position: { x: 450, y: 680 } })
  await first.waitUntil(() => first.layout('id:image-lightbox') === null, { timeout: 5000 })

  const second = await open('./src/spikes/image-lightbox-app.tsx')
  await second.setViewport(900, 700)
  await second.waitUntil(() => second.layout('id:image-lightbox') !== null, { timeout: 5000 })
  await second.keyboard.press('Escape')
  await second.waitUntil(() => second.layout('id:image-lightbox') === null, { timeout: 5000 })
}, 60_000)
