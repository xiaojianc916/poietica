import { expect, open, test } from 'nsh/test'

function stateOf(app: Awaited<ReturnType<typeof open>>): string {
  return app.texts().find((text) => text === 'no-tab' || text.includes('|')) ?? ''
}

test('browser runtime navigation flags, draft protection, reload/stop and recently closed', async () => {
  const app = await open('./src/spikes/browser-runtime-app.tsx')
  await app.setViewport(900, 500)
  await app.waitUntil(() => app.texts().includes('no-tab'), { timeout: 10000 })

  await app.press('id:probe-new')
  await app.waitUntil(() => stateOf(app).includes('browser-1|'), { timeout: 5000 })
  expect(stateOf(app)).toContain('loading=false|back=false|forward=false|editing=false')

  await app.press('id:probe-go-sample')
  await app.waitUntil(() => stateOf(app).includes('https://example.org|'), { timeout: 5000 })
  expect(stateOf(app)).toContain('address=https://example.org|url=https://example.org|title=example.org|loading=true')

  await app.press('id:probe-nav-back')
  await app.waitUntil(() => stateOf(app).includes('页面 A'), { timeout: 5000 })
  expect(stateOf(app)).toContain('url=https://example.org/a|')
  expect(stateOf(app)).toContain('loading=false|back=true|forward=false')

  await app.press('id:probe-nav-forward')
  await app.waitUntil(() => stateOf(app).includes('页面 B'), { timeout: 5000 })
  expect(stateOf(app)).toContain('loading=false|back=true|forward=true')

  await app.press('id:probe-edit-start')
  await app.waitUntil(() => stateOf(app).includes('address=draft.example|'), { timeout: 5000 })
  await app.press('id:probe-nav-during-edit')
  await app.waitUntil(() => stateOf(app).includes('重定向结果'), { timeout: 5000 })
  expect(stateOf(app)).toContain('address=draft.example|url=https://example.org/redirect|')
  await app.press('id:probe-edit-end')
  await app.waitUntil(() => stateOf(app).includes('address=https://example.org/redirect|'), { timeout: 5000 })

  await app.press('id:probe-reload')
  await app.waitUntil(() => stateOf(app).includes('loading=true'), { timeout: 5000 })
  await app.press('id:probe-stop')
  await app.waitUntil(() => stateOf(app).includes('loading=false'), { timeout: 5000 })

  await app.press('id:probe-close-active')
  await app.waitUntil(() => stateOf(app) === 'no-tab', { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('重定向结果@https://example.org/redirect')), {
    timeout: 5000,
  })

  await app.press('id:probe-new')
  await app.waitUntil(() => stateOf(app).includes('browser-2|'), { timeout: 5000 })
  await app.press('id:probe-close-active')
  await app.waitUntil(() => stateOf(app) === 'no-tab', { timeout: 5000 })
  const recent = app.texts().find((text) => text.includes('@')) ?? ''
  expect(recent).not.toContain('新标签页@')

  await app.press('id:probe-reopen')
  await app.waitUntil(() => stateOf(app).includes('https://example.org/redirect|'), { timeout: 5000 })
  expect(stateOf(app)).toContain('title=重定向结果')
}, 60_000)
