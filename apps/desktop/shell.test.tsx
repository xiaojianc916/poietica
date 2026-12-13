import { expect, open, test } from 'nsh/test'

/*
 * 外壳：三列几何、两侧拖拽、开合、坞标签条。
 *
 * 数值与 Electron 的 workspace-shell 同一份（LAYOUT_LIMITS）：侧栏 220–360、右坞 320–800、
 * 主列地板 360；默认 280 / 560；顶栏 36、卡片留白 8、圆角 16。
 */

test('shell columns and splitter drag', async () => {
  const app = await open('./src/spikes/shell-app.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.layout('id:sidebar') !== null, { timeout: 10000 })

  expect(app.layout('id:chrome')).toMatchObject({ height: 36 })
  expect(app.layout('id:sidebar')).toMatchObject({ width: 280 })
  expect(app.layout('id:dock-column')).toMatchObject({ width: 560 })
  /* 右坞面板宽 = 列宽 − 卡片留白。 */
  expect(app.layout('id:dock-panel')).toMatchObject({ width: 552 })

  /* 右坞左缘：向左拖 60 → 620（拖的是左缘，往左变大）。上限 = 1280 − 360 − 280 = 640。 */
  await app.drag('id:splitter-start', { x: -60 })
  await app.waitUntil(() => app.layout('id:dock-column')?.width === 620, { timeout: 5000 })
  await app.drag('id:splitter-start', { x: -300 })
  await app.waitUntil(() => app.layout('id:dock-column')?.width === 640, { timeout: 5000 })

  /* 侧栏右缘：向右拖 40 → 320；再拖 200 被夹在 360。 */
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

  /* 标签条 40 高；切到审查。 */
  expect(app.layout('id:dock-tab-strip')).toMatchObject({ height: 40 })
  await app.press('id:dock-tab-review')
  await app.waitUntil(() => app.texts().some((text) => text.includes('面板 review')), { timeout: 5000 })

  /* 点标签上的关闭：坞收起到 0（零宽视图查不到布局），主区吃满到 1280 − 280 − 8。 */
  await app.press('id:dock-tab-close-review')
  await app.waitUntil(() => app.layout('id:dock-column') === null, { timeout: 5000 })
  expect(app.layout('id:main-panel')?.width).toBe(992)

  /* 再打开：列宽补回 560，内容还在（收起期间没卸载）。 */
  await app.press('id:fixture-open-dock')
  await app.waitUntil(() => app.layout('id:dock-column')?.width === 560, { timeout: 5000 })
  expect(app.texts().some((text) => text.includes('面板 review'))).toBe(true)
}, 60_000)
