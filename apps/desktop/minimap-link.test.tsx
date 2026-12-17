import { expect, open, test } from 'nsh/test'

async function launch() {
  const app = await open('./src/spikes/minimap-link-app.tsx')
  await app.setViewport(1280, 820)
  await app.waitUntil(() => app.layout('id:conversation-minimap') !== null, { timeout: 20000 })
  return app
}

test('link card shows connection line and expands its reason', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')

  expect(text()).toContain('正在重新连接 1/3')
  expect(text()).toContain('连接已恢复')
  expect(text()).not.toContain('连接超时，正在重拨')

  await app.press('id:link-row-link-1')
  await app.waitUntil(() => app.layout('id:link-body-link-1') !== null, { timeout: 5000 })
  expect(text()).toContain('连接超时，正在重拨')

  await app.press('id:link-row-link-1')
  await app.waitUntil(() => app.layout('id:link-body-link-1') === null, { timeout: 5000 })
  expect(text()).not.toContain('连接超时，正在重拨')
}, 60_000)

test('minimap shows outline ticks, hover preview and cold tick loads older page', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')
  const calls = () => app.texts().find((entry) => entry.startsWith('page:') || entry.includes('|page:')) ?? ''

  expect(app.layout('id:minimap-tick-t1')).not.toBeNull()
  expect(app.layout('id:minimap-tick-t2')).not.toBeNull()
  expect(app.layout('id:minimap-tick-t3')).not.toBeNull()
  expect(app.layout('id:minimap-tick-t4')).not.toBeNull()
  expect(app.layout('label:第 1 轮，共 4 轮：旧问题一')).not.toBeNull()
  expect(text()).toContain('第三答')
  expect(text()).not.toContain('旧回答一')

  expect(text()).not.toContain('旧问题一')
  await app.hover('id:minimap-tick-t2')
  await app.waitUntil(() => text().includes('旧问题二') && text().includes('旧回答二'), { timeout: 5000 })
  expect(app.layout('id:minimap-preview')).not.toBeNull()

  await app.press('id:minimap-tick-t1')
  await app.waitUntil(() => calls().includes('page:t3:t1'), { timeout: 5000 })
  await app.waitUntil(() => text().includes('旧问题一') && text().includes('旧回答一'), { timeout: 5000 })
  await app.waitUntil(() => text().includes('旧回答二'), { timeout: 5000 })
  expect(text()).toContain('第三答')
  const before = calls()
  await app.press('id:minimap-tick-t4')
  await app.wait(200)
  expect(calls()).toBe(before)
}, 60_000)

test('scrolling to the top loads the older page automatically', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')
  const calls = () => app.texts().find((entry) => entry.includes('page:')) ?? ''

  await app.waitUntil(() => text().includes('第三答'), { timeout: 5000 })
  expect(text()).not.toContain('旧回答一')
  expect(calls()).toBe('')

  await app.scroll('id:thread-list', -1200)
  await app.wait(300)
  expect(app.layout('id:thread-to-latest')).not.toBeNull()
  await app.waitUntil(() => text().includes('旧回答一') && text().includes('旧回答二'), { timeout: 10000 })
  expect(calls()).toContain('page:t3:')
}, 60_000)
