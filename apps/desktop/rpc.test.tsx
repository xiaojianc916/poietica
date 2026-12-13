import { expect, open, test } from 'nsh/test'

test('core sidecar roundtrip', async () => {
  const app = await open('./src/spikes/rpc-app.tsx')
  await app.waitUntil(() => app.texts().some((text) => text.includes('core ready')), { timeout: 40000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('providers')), { timeout: 20000 })
  const status = app.texts().find((text) => text.includes('core ready'))
  expect(status).toContain('protocol 91')
  expect(status).toContain('providers')
})
