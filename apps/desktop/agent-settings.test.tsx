import { expect, open, test } from 'nsh/test'

test('agent settings pages', async () => {
  const app = await open('./src/spikes/agent-settings-app.tsx')
  await app.setViewport(800, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('记忆后端')), { timeout: 10000 })

  const before = app.texts().join(' | ')
  expect(before).toContain('召回条数')
  expect(before).not.toContain('别处的记忆开关')
  expect(before).not.toContain('回溯索引')
  expect(before).not.toContain('命令行')
  expect(before).not.toContain('语气')

  await app.press('id:agent-setting-memory.backend')
  await app.waitUntil(() => app.texts().some((text) => text.includes('hindsight')), { timeout: 5000 })
  await app.press('text:hindsight')
  await app.waitUntil(() => app.texts().some((text) => text.includes('回溯索引')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('memory.backend=hindsight')

  await app.type('id:agent-setting-memory.key', 'sk-test')
  await app.submit('id:agent-setting-memory.key')
  await app.waitUntil(() => app.texts().some((text) => text.includes('memory.key=sk-test')), { timeout: 5000 })

  await app.press('id:fixture-tab-persona')
  await app.waitUntil(() => app.texts().some((text) => text.includes('语气')), { timeout: 5000 })
  expect(app.texts().join(' | ')).not.toContain('记忆后端')

  await app.press('id:fixture-tab-caps')
  await app.waitUntil(() => app.texts().some((text) => text.includes('电脑操控')), { timeout: 5000 })
  await app.waitUntil(() => app.layout('id:capability-computerUse') !== null, { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('浏览器控制')
  await app.press('id:capability-computerUse')
  await app.waitUntil(() => app.texts().some((text) => text.includes('computerUse=true')), { timeout: 5000 })
}, 60_000)
