import { expect, open, test } from 'nsh/test'

async function launch() {
  const app = await open('./src/spikes/timeline-live-app.tsx')
  await app.setViewport(1280, 900)
  await app.waitUntil(() => app.texts().some((text) => text.includes('旧回答在这里。')), { timeout: 20000 })
  return app
}

test('timeline live: 新消息气泡接在旧对话后面，动态过程组第一次点击就展开工具', async () => {
  const app = await launch()

  await app.press('id:live-send')
  await app.waitUntil(() => app.texts().some((text) => text.includes('新消息')), { timeout: 5000 })
  const sent = app.layout('text:新消息')
  const old = app.layout('text:旧回答在这里。')
  expect(sent).not.toBeNull()
  expect(old).not.toBeNull()
  if (sent !== null && old !== null) expect(sent.y).toBeGreaterThan(old.y)

  await app.press('id:live-start')
  await app.waitUntil(() => app.texts().some((text) => text.includes('第二个问题')), { timeout: 5000 })
  await app.press('id:live-thought-start')
  await app.press('id:live-thought-delta')
  await app.waitUntil(() => app.texts().some((text) => text.includes('让我先仔细阅读项目里的布局常量')), {
    timeout: 5000,
  })
  expect(app.texts().some((text) => text.includes('正在思考'))).toBe(false)
  await app.screenshot('.artifacts/pixel/nsh-timeline-live-thought.png')

  await app.press('id:live-thought-done')
  await app.press('id:live-tool1')
  await app.press('id:live-tool2')
  await app.waitUntil(() => app.layout('id:group-group-think-2') !== null, { timeout: 5000 })

  await app.press('id:group-group-think-2')
  await app.waitUntil(() => app.layout('id:tool-tool-1') !== null && app.layout('id:tool-tool-2') !== null, {
    timeout: 5000,
  })
  const members = app.layout('id:group-members-group-think-2')
  expect(members).not.toBeNull()

  const row1 = app.layout('id:tool-tool-1')
  const row2 = app.layout('id:tool-tool-2')
  expect(row1).not.toBeNull()
  expect(row2).not.toBeNull()
  if (row1 !== null && row2 !== null) expect(Math.round(row2.y - (row1.y + row1.height))).toBeLessThanOrEqual(3)

  await app.press('id:tool-tool-1')
  await app.waitUntil(() => app.layout('id:tool-drawer-tool-1') !== null, { timeout: 5000 })
  expect(app.texts().some((text) => text.includes('git status --short'))).toBe(true)

  await app.screenshot('.artifacts/pixel/nsh-timeline-live-tools.png')
}, 120_000)

test('timeline live: 流式回复由 TextView 增量渲染；正常完成与异常停止后过程都能收起再点开', async () => {
  const app = await launch()
  await app.press('id:live-start')
  await app.press('id:live-thought-start')
  await app.press('id:live-thought-delta')
  await app.press('id:live-thought-done')
  await app.press('id:live-tool1')
  await app.press('id:live-tool2')
  await app.press('id:live-tools-done')
  await app.waitUntil(() => app.layout('id:group-group-think-2') !== null, { timeout: 5000 })

  await app.press('id:live-reply-start')
  await app.press('id:live-reply-one')
  await app.waitUntil(
    () =>
      app.layout('id:streaming-prose') !== null && app.texts().some((text) => text.includes('这是流式回答的第一段')),
    {
      timeout: 5000,
    },
  )
  await app.press('id:live-reply-two')
  await app.waitUntil(() => app.texts().some((text) => text.includes('第二段带了列表')), { timeout: 5000 })
  expect(app.layout('id:streaming-prose')).not.toBeNull()
  await app.wait(500)
  expect(app.layout('id:streaming-prose')).not.toBeNull()
  expect(app.spanStyle('text:这是流式回答的第一段，马上还会有第二段。').color).toBe('#15140fff')
  await app.screenshot('.artifacts/pixel/nsh-timeline-live-stream.png')

  await app.press('id:live-reply-done')
  await app.press('id:live-finish')
  await app.waitUntil(() => app.layout('id:reply-reply-2') !== null, { timeout: 5000 })
  await app.waitUntil(() => app.layout('id:group-group-think-2') === null, { timeout: 5000 })
  expect(app.texts().some((text) => text.includes('已完成，用时 4秒'))).toBe(true)

  await app.press('id:live-cancel-start')
  await app.press('id:live-cancel-thought')
  await app.press('id:live-cancel-tools')
  await app.waitUntil(() => app.layout('id:group-group-think-3') !== null, { timeout: 5000 })
  await app.press('id:live-cancel')
  await app.waitUntil(() => app.texts().some((text) => text.includes('已停止')), { timeout: 5000 })
  expect(app.layout('id:group-group-think-3')).toBeNull()
  await app.press('id:seal-label-seal-t3')
  await app.waitUntil(() => app.layout('id:group-group-think-3') !== null, { timeout: 5000 })
  expect(app.texts().some((text) => text.includes('运行 2 条命令'))).toBe(true)
  await app.screenshot('.artifacts/pixel/nsh-timeline-live-cancelled.png')
}, 120_000)

test('timeline live: 「正在思考」占位在运行时持续扫光，且不是静态字', async () => {
  const app = await launch()
  await app.press('id:live-start')
  await app.press('id:live-thought-start')
  await app.waitUntil(() => app.texts().some((text) => text.includes('正在思考')), { timeout: 5000 })
  await app.wait(5000)
  const before = await app.screenshot('.artifacts/pixel/nsh-timeline-shimmer-a.png')
  await app.wait(900)
  const after = await app.screenshot('.artifacts/pixel/nsh-timeline-shimmer-b.png')
  expect(before.byteLength).toBeGreaterThan(0)
  expect(after.byteLength).toBeGreaterThan(0)
  expect(Array.from(before).join(',')).not.toBe(Array.from(after).join(','))
}, 120_000)

test('timeline live: user bubble shows file and image attachment chips for a submission', async () => {
  const app = await launch()
  await app.press('id:live-send-attached')
  await app.waitUntil(() => app.texts().some((text) => text.includes('带附件的问题')), { timeout: 5000 })
  await app.waitUntil(() => app.texts().includes('notes.pdf') && app.texts().includes('chart.png'), { timeout: 5000 })
  await app.press('label:预览 chart.png')
  await app.waitUntil(() => app.layout('id:image-lightbox') !== null, { timeout: 5000 })
  await app.press('id:image-lightbox-close')
  await app.waitUntil(() => app.layout('id:image-lightbox') === null, { timeout: 5000 })
  await app.press('id:live-start-attached')
  await app.wait(400)
  expect(app.texts()).toContain('notes.pdf')
  expect(app.texts()).toContain('chart.png')
  await app.press('id:live-load-history-attachments')
  await app.waitUntil(() => app.texts().includes('history.pdf'), { timeout: 5000 })
  await app.waitUntil(() => app.texts().includes('history.png'), { timeout: 5000 })
  await app.waitUntil(() => app.layout('id:said-image-turn-t0-history.png') !== null, { timeout: 5000 })
  await app.press('id:said-image-turn-t0-history.png')
  await app.waitUntil(() => app.layout('id:image-lightbox') !== null, { timeout: 5000 })
  await app.press('id:image-lightbox-close')
  await app.waitUntil(() => app.layout('id:image-lightbox') === null, { timeout: 5000 })
  expect(app.texts()).toContain('旧回答在这里。')
}, 60_000)
