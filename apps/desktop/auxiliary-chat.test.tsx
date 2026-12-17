import { expect, open, test } from 'nsh/test'

test('auxiliary chat loads topics, streams deltas, stops and inserts', async () => {
  const app = await open('./src/spikes/auxiliary-chat-app.tsx')
  await app.setViewport(420, 760)
  await app.waitUntil(() => app.texts().some((text) => text.includes('旧问题')), { timeout: 10000 })

  await app.press('id:auxiliary-recent-t0')
  await app.waitUntil(() => app.texts().some((text) => text.includes('旧答案')), { timeout: 5000 })
  expect(app.texts()).toContain('全部话题')
  await app.press('id:auxiliary-back')
  await app.waitUntil(() => app.layout('id:auxiliary-recent-t0') !== null, { timeout: 5000 })

  await app.type('id:auxiliary-input', '新问题')
  await app.press('id:auxiliary-send')
  await app.waitUntil(() => app.texts().some((text) => text.includes('正在想…')), { timeout: 5000 })
  expect(app.layout('id:auxiliary-stop')).not.toBeNull()

  await app.press('id:probe-delta')
  await app.waitUntil(() => app.texts().some((text) => text.includes('第一截')), { timeout: 5000 })
  await app.press('id:probe-finish')
  await app.waitUntil(() => app.texts().some((text) => text.includes('第一截 收口')), { timeout: 5000 })
  expect(app.layout('id:auxiliary-stop')).toBeNull()

  await app.press('id:auxiliary-insert')
  await app.waitUntil(() => app.texts().some((text) => text === 'inserted:第一截 收口'), { timeout: 5000 })
  await app.press('id:probe-notice')
  await app.waitUntil(() => app.texts().some((text) => text.includes('话题没能存盘')), { timeout: 5000 })
  await app.press('id:auxiliary-notice-close')
  await app.waitUntil(() => !app.texts().some((text) => text.includes('话题没能存盘')), { timeout: 5000 })

  await app.type('id:auxiliary-input', '要停的')
  await app.press('id:auxiliary-send')
  await app.waitUntil(() => app.layout('id:auxiliary-stop') !== null, { timeout: 5000 })
  await app.press('id:auxiliary-stop')
  await app.waitUntil(() => app.texts().some((text) => text === '已停止'), { timeout: 5000 })
  expect(app.layout('id:auxiliary-retry')).not.toBeNull()

  await app.press('id:auxiliary-topics')
  await app.waitUntil(() => app.layout('id:palette-row-side-t0') !== null, { timeout: 5000 })
  await app.press('id:palette-row-side-t0')
  await app.waitUntil(() => app.texts().some((text) => text.includes('旧答案')), { timeout: 5000 })
}, 60_000)
