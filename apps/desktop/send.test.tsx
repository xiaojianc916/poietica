import { expect, open, test } from 'nsh/test'

test('submit reaches the timeline', async () => {
  const app = await open('./src/spikes/send-app.tsx')
  await app.waitUntil(() => (app.texts().find((text) => text.startsWith('rows=')) ?? '').includes('rows=0') === false, {
    timeout: 40000,
  })
  const rows = app.texts().find((text) => text.startsWith('rows=')) ?? ''
  expect(rows).toContain('user')
  console.log(app.texts().join(' | '))
})
