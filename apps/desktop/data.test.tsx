import { expect, open, test } from 'nsh/test'

test('core data link', async () => {
  const app = await open('./src/spikes/data-app.tsx')
  await app.waitUntil(() => app.texts().some((text) => text.includes('protocol 93')), { timeout: 40000 })
  const status = app.texts().find((text) => text.includes('protocol 93'))
  expect(status).toBeDefined()
  await app.waitUntil(() => app.texts().some((text) => text.startsWith('providers:')), { timeout: 10000 })
  expect(app.texts().some((text) => text.startsWith('threads:'))).toBe(true)
  expect(app.texts().some((text) => text.startsWith('workspaces:'))).toBe(true)
})
