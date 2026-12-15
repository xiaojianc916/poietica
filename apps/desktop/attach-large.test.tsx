import { expect, open, test } from 'nsh/test'

test('a 2 MB pasted image imports without overflowing the core stdin queue', async () => {
  const app = await open('./src/spikes/attach-large-app.tsx')
  await app.setViewport(700, 300)
  await app.waitUntil(() => app.texts().some((text) => text.includes('ready')), { timeout: 40000 })
  await app.press('id:attach-large-go')
  await app.waitUntil(() => app.texts().some((text) => text.includes('count:1')), { timeout: 30000 })
  expect(app.texts().some((text) => text.includes('添加附件失败'))).toBe(false)
}, 120_000)
