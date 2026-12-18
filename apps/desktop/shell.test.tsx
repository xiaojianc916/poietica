import { expect, open, test } from 'nsh/test'

test('shell columns and splitter drag', async () => {
  const app = await open('./src/spikes/shell-app.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.layout('id:sidebar') !== null, { timeout: 10000 })

  expect(app.layout('id:chrome')).toMatchObject({ height: 36 })
  expect(app.layout('id:sidebar')).toMatchObject({ width: 280 })
  expect(app.layout('id:dock-column')).toMatchObject({ width: 560 })
  expect(app.layout('id:dock-panel')).toMatchObject({ width: 552 })
  const main = app.layout('id:main-panel')
  const dock = app.layout('id:dock-panel')
  expect(main).not.toBeNull()
  expect(dock).not.toBeNull()
  if (main !== null && dock !== null) {
    expect(800 - (main.y + main.height)).toBe(8)
    expect(800 - (dock.y + dock.height)).toBe(8)
    expect(1280 - (dock.x + dock.width)).toBe(8)
  }

  await app.drag('id:splitter-start', { x: -60 })
  await app.waitUntil(() => app.layout('id:dock-column')?.width === 620, { timeout: 5000 })
  await app.drag('id:splitter-start', { x: -300 })
  await app.waitUntil(() => app.layout('id:dock-column')?.width === 640, { timeout: 5000 })

  await app.drag('id:splitter-end', { x: 40 })
  await app.waitUntil(() => app.layout('id:sidebar')?.width === 320, { timeout: 5000 })
  await app.drag('id:splitter-end', { x: 200 })
  await app.waitUntil(() => app.layout('id:sidebar')?.width === 360, { timeout: 5000 })

  expect(true).toBe(true)
}, 60_000)

test('dock closes and tab strip switches panels', async () => {
  const app = await open('./src/spikes/shell-app.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('面板 files')), { timeout: 10000 })

  expect(app.layout('id:dock-tab-strip')).toMatchObject({ height: 40 })
  await app.press('id:dock-tab-review')
  await app.waitUntil(() => app.texts().some((text) => text.includes('面板 review')), { timeout: 5000 })

  await app.press('id:dock-tab-close-review')
  await app.waitUntil(() => app.layout('id:dock-column') === null, { timeout: 5000 })
  expect(app.layout('id:main-panel')?.width).toBe(992)

  await app.press('id:fixture-open-dock')
  await app.waitUntil(() => app.layout('id:dock-column')?.width === 560, { timeout: 5000 })
  expect(app.texts().some((text) => text.includes('面板 review'))).toBe(true)
}, 60_000)
