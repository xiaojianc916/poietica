import { expect, open, test } from 'nsh/test'

/*
 * 时间线状态行：压缩（marker compaction）、自动重试（notice source=auto_retry）、错误/告警提示。
 * 夹具在 src/spikes/timeline-status-app.tsx：静态页 + 按钮推进事件（压缩开始/完成、重试失败/恢复）。
 */

async function launch() {
  const app = await open('./src/spikes/timeline-status-app.tsx')
  await app.setViewport(1280, 900)
  await app.waitUntil(() => app.texts().some((text) => text.includes('上下文已压缩 39.9K → 23.7K')), {
    timeout: 20000,
  })
  return app
}

test('status rows: compaction labels, expansion, summary copy and live marker updates', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')

  expect(text()).toContain('上下文已压缩 39.9K → 23.7K')
  expect(text()).toContain('交接失败')

  /* 展开完成态压缩行：说明 + 摘要 + 复制。 */
  await app.press('id:compaction-row-compaction-1')
  await app.waitUntil(() => app.layout('id:compaction-body-compaction-1') !== null, { timeout: 5000 })
  expect(text()).toContain('较早的对话已替换为这份摘要。')
  expect(text()).toContain('早先摘要')
  expect(text()).toContain('前两轮的要点。')

  await app.press('id:compaction-copy-compaction-1')
  await app.waitUntil(() => text().includes('摘要已复制'), { timeout: 5000 })
  expect(app.clipboard()).toContain('早先摘要')

  /* 失败的交接压缩：只有备注，没有摘要与复制键。 */
  await app.press('id:compaction-row-compaction-2')
  await app.waitUntil(() => app.layout('id:compaction-body-compaction-2') !== null, { timeout: 5000 })
  expect(text()).toContain('模型拒绝')
  expect(app.layout('id:compaction-copy-compaction-2')).toBeNull()

  /* 实时压缩：开始写「正在压缩上下文…」，收尾原地替换成带用量的完成句。 */
  await app.press('id:status-compaction-start')
  await app.waitUntil(() => text().includes('正在压缩上下文…'), { timeout: 5000 })
  await app.press('id:status-compaction-finish')
  await app.waitUntil(() => text().includes('上下文已压缩 1K → 500'), { timeout: 5000 })
  expect(text()).not.toContain('正在压缩上下文…')
}, 60_000)

test('status rows: retry grouping, copy and removal on recovery', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')

  expect(text()).toContain('正在重试 1/5')

  await app.press('id:status-retry-fail')
  await app.waitUntil(() => text().includes('重试 5 次仍失败'), { timeout: 5000 })
  expect(text()).toContain('失败')

  await app.press('id:retry-row-retry-1')
  await app.waitUntil(() => app.layout('id:retry-body-retry-1') !== null, { timeout: 5000 })
  expect(text()).toContain('3 次请求失败')
  expect(text()).toContain('第 1–2 次请求')
  expect(text()).toContain('第 3 次请求')
  expect(text()).toContain('连接超时')
  expect(text()).toContain('证书错误')

  await app.press('id:retry-copy-retry-1')
  await app.waitUntil(() => text().includes('报错已复制'), { timeout: 5000 })
  expect(app.clipboard()).toContain('第 1–2 次请求：连接超时')
  expect(app.clipboard()).toContain('第 3 次请求：证书错误')

  /* 恢复后这一格整个撤掉（原版：成功的重试不再上屏）。 */
  await app.press('id:status-retry-recover')
  await app.waitUntil(() => app.layout('id:retry-row-retry-1') === null, { timeout: 5000 })
  expect(text()).not.toContain('重试 5 次仍失败')
}, 60_000)

test('status rows: error and warning notices copy the full text', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')

  expect(text()).toContain('模型 x/y 不可用。可选：a、b、c')
  expect(text()).toContain('已经接近上下文上限')
  expect(text()).not.toContain('不应出现的信息')

  await app.press('id:notice-copy-err-1')
  await app.waitUntil(() => app.accessibility('label:报错信息已复制') !== null, { timeout: 5000 })
  expect(app.clipboard()).toBe('模型 x/y 不可用。可选：a、b、c')

  await app.press('id:notice-copy-warn-1')
  await app.waitUntil(() => app.accessibility('label:提示信息已复制') !== null, { timeout: 5000 })
  expect(app.clipboard()).toBe('已经接近上下文上限')
}, 60_000)
