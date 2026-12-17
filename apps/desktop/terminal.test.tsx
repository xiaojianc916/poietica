import { expect, open, test } from 'nsh/test'

test('terminal dock opens, adds, switches and closes tabs through one persistent runtime', async () => {
  const app = await open('./src/spikes/terminal-live-app.tsx')
  await app.setViewport(900, 600)
  await app.waitUntil(() => app.layout('id:terminal-dock') !== null, { timeout: 15000 })
  await app.waitUntil(() => app.layout('id:terminal-tab-terminal-1') !== null, { timeout: 15000 })
  expect(app.texts()).toContain('终端 1')

  await app.press('id:terminal-send-echo')
  await app.waitUntil(() => app.texts().some((text) => text.includes('POIETICA_PTY_OK')), { timeout: 15000 })
  expect(app.texts().join(' | ')).not.toContain('无法启动终端')
  await app.press('id:terminal-resize')

  await app.press('id:terminal-new')
  await app.waitUntil(() => app.layout('id:terminal-tab-terminal-2') !== null, { timeout: 10000 })
  expect(app.texts()).toContain('终端 2')
  expect(app.layout('id:terminal-tab-terminal-1')).not.toBeNull()

  await app.press('id:terminal-toggle-panel')
  await app.waitUntil(() => app.layout('id:terminal-hidden') !== null, { timeout: 10000 })
  expect(app.layout('id:terminal-tab-terminal-2')).toBeNull()
  await app.press('id:terminal-toggle-panel')
  await app.waitUntil(() => app.layout('id:terminal-tab-terminal-2') !== null, { timeout: 10000 })
  expect(app.layout('id:terminal-tab-terminal-1')).not.toBeNull()

  await app.press('id:terminal-tab-terminal-1')
  await app.press('id:terminal-close-terminal-2')
  await app.waitUntil(() => app.layout('id:terminal-tab-terminal-2') === null, { timeout: 10000 })
  expect(app.layout('id:terminal-tab-terminal-1')).not.toBeNull()
  expect(app.texts()).toContain('终端 1')
  expect(app.texts()).not.toContain('终端 2')
}, 60_000)
