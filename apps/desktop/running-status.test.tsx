import { expect, open, test } from 'nsh/test'

/*
 * 「深度求索中」那一行（原版 running-status）：真在跑时挂在转录末尾，报时长、带鲸鱼尾。
 * 静止时不该在。
 */

test('running status line appears while a turn runs', async () => {
  const app = await open('./src/spikes/running-app.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('你好，有什么需要处理的？')), {
    timeout: 20000,
  })

  await app.waitUntil(() => app.layout('id:running-status') !== null, { timeout: 10000 })
  const text = app.texts().find((held) => held.includes('深度求索中')) ?? ''
  expect(text).toContain('深度求索中')
  expect(text).toContain('用时')

  const light = await app.screenshot('.artifacts/pixel/nsh-running-status.png')
  expect(light.byteLength).toBeGreaterThan(0)

  /* 深色那一档：用户实际看的就是它，颜色（cp-deep-diving）必须对。 */
  await app.setColorScheme('dark')
  const dark = await app.screenshot('.artifacts/pixel/nsh-running-status-dark.png')
  expect(dark.byteLength).toBeGreaterThan(0)
}, 60_000)
