import { open, test } from 'nsh/test'

test('permission posture selection persists as intent and draft controls keep it after reread', async () => {
  const app = await open('./src/spikes/permission-persist-app.tsx')
  await app.setViewport(700, 300)
  await app.waitUntil(() => app.texts().some((text) => text.includes('ready')), { timeout: 40000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('current:')), { timeout: 10000 })
  /* 先压到「帮我批准」再选「完全访问」：从非 auto 的初值起算，证明切换不是继承上一次的盘上值。 */
  await app.press('id:pp-select-yolo')
  await app.waitUntil(() => app.texts().some((text) => text.includes('current:yolo')), { timeout: 5000 })
  await app.press('id:pp-select')
  await app.waitUntil(() => app.texts().some((text) => text.includes('intent:auto')), { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('current:auto')), { timeout: 5000 })
  await app.press('id:pp-refresh')
  await app.wait(300)
  await app.waitUntil(() => app.texts().some((text) => text.includes('current:auto')), { timeout: 5000 })
}, 120_000)
