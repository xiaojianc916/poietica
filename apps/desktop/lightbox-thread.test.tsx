import { expect, open, test } from 'nsh/test'

/* 对话页灯箱分组：工具输出的多张截图成一组，点第二张从第二张开始翻页。 */

test('tool screenshot group opens at the clicked image and pages', async () => {
  const app = await open('./src/spikes/lightbox-thread-app.tsx')
  await app.setViewport(1100, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('看看截图与正文里的图')), { timeout: 10000 })
  expect(app.texts()).toContain('parsed-images=2')

  await app.press('id:seal-label-seal-turn-1')
  await app.waitUntil(() => app.layout('id:tool-tool-1') !== null, { timeout: 5000 })
  await app.press('id:tool-tool-1')
  await app.waitUntil(() => app.layout('id:tool-image-tool-1-1') !== null, { timeout: 5000 })

  await app.press('id:tool-image-tool-1-1')
  await app.waitUntil(() => app.layout('id:image-lightbox') !== null, { timeout: 5000 })
  await app.waitUntil(() => app.texts().includes('2 / 2'), { timeout: 5000 })
  expect(app.accessibility('id:image-lightbox-next')?.disabled).toBe(true)
  expect(app.accessibility('id:image-lightbox-prev')?.disabled).toBe(false)

  await app.press('id:image-lightbox-prev')
  await app.waitUntil(() => app.texts().includes('1 / 2'), { timeout: 5000 })
  expect(app.accessibility('id:image-lightbox-prev')?.disabled).toBe(true)

  await app.press('id:image-lightbox-close')
  await app.waitUntil(() => app.layout('id:image-lightbox') === null, { timeout: 5000 })
}, 60_000)
