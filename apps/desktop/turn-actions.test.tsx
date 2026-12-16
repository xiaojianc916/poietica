import { expect, open, test } from 'nsh/test'

/*
 * 时间线回合改动（turn changes）与回复操作（复制 / 分叉 / 重写 / token 用量 / 撤销 / 文件 diff）：
 * 夹具 src/spikes/turn-actions-app.tsx（真实 ThreadSession + 假 Core + 真实 FilesViewerPanel）。
 */

async function launch() {
  const app = await open('./src/spikes/turn-actions-app.tsx')
  await app.setViewport(1440, 860)
  await app.waitUntil(() => app.layout('id:reply-actions-2') !== null, { timeout: 20000 })
  return app
}

test('reply actions: copy, fork, rewrite and usage on the latest reply', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')
  const calls = () => app.texts().find((entry) => entry.includes('fork:') || entry.includes('rewrite:')) ?? ''

  expect(text()).toContain('这是完整回答。')
  expect(text()).toContain('1.5K token')
  expect(text()).toContain('2 个文件已更改')
  expect(text()).toContain('+12')
  expect(text()).toContain('-6')

  /* 复制：写入剪贴板并出现已复制态。 */
  await app.press('id:reply-copy-2')
  await app.waitUntil(() => app.accessibility('label:已复制') !== null, { timeout: 5000 })
  expect(app.clipboard()).toBe('这是完整回答。')

  /* 分叉按轮号给引擎（keepTurns=2）；重写给的是轮号 2。 */
  await app.press('id:reply-fork-2')
  await app.waitUntil(() => calls().includes('fork:2'), { timeout: 5000 })
  await app.press('id:reply-rewrite-2')
  await app.waitUntil(() => calls().includes('rewrite:2'), { timeout: 5000 })
}, 60_000)

test('turn changes: expand files, open diff in right dock, rewind confirm and reverted state', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')
  const calls = () =>
    app.texts().find((entry) => entry.includes('preview:') || entry.includes('apply:') || entry.includes('diff:')) ?? ''

  /* 展开文件清单：文件名与目录分开两段，增删各自一列。 */
  await app.press('id:turn-changes-toggle-2')
  await app.waitUntil(() => app.layout('id:turn-changes-file-2-src/cache.ts') !== null, { timeout: 5000 })
  expect(text()).toContain('cache.ts')
  expect(text()).toContain('src')
  expect(text()).toContain('README.md')

  /* 撤销：先 preview → 确认框说明数量 → 确认后 apply，条翻成「已撤销」并禁用。 */
  await app.press('id:turn-changes-rewind-2')
  await app.waitUntil(() => app.layout('id:turn-rewind-dialog') !== null, { timeout: 5000 })
  expect(text()).toContain('把这一轮改过的 2 个文件恢复成改动前的样子。')
  expect(calls()).toContain('preview:2')
  await app.press('id:confirm-accept')
  await app.waitUntil(() => calls().includes('apply:2'), { timeout: 5000 })
  await app.waitUntil(() => text().includes('已撤销'), { timeout: 5000 })
  await app.waitUntil(() => app.layout('id:turn-rewind-dialog') === null, { timeout: 5000 })

  /* 点文件行：右坞文件预览显示这一轮的 diff（第 2 轮）。 */
  await app.press('id:turn-changes-file-2-src/cache.ts')
  await app.waitUntil(() => app.layout('id:files-turn-diff') !== null, { timeout: 5000 })
  await app.waitUntil(() => calls().includes('diff:2:src/cache.ts'), { timeout: 5000 })
  expect(app.texts()).toContain('第 2 轮')
  expect(app.texts()).toContain('src/cache.ts')
  expect(app.layout('id:files-turn-diff-content')?.height ?? 0).toBeGreaterThan(0)
  await app.press('id:files-turn-diff-wrap')
  expect(app.layout('id:files-turn-diff-content')).not.toBeNull()
}, 60_000)

test('turn changes: unsafe rewind shows blocked dialog with disabled confirm', async () => {
  const app = await launch()
  await app.press('id:fixture-blocked')
  await app.press('id:turn-changes-rewind-2')
  await app.waitUntil(() => app.layout('id:turn-rewind-dialog') !== null, { timeout: 5000 })
  const text = app.texts().join(' | ')
  expect(text).toContain('这一轮有 1 个被改过，不能撤销。')
  /* 确认键禁用：按下去不触发 apply。 */
  await app.press('id:turn-rewind-blocked-confirm').catch(() => undefined)
  expect(app.texts().find((entry) => entry.includes('apply:')) ?? '').not.toContain('apply:2')
  await app.press('id:turn-rewind-blocked-cancel')
  await app.waitUntil(() => app.layout('id:turn-rewind-dialog') === null, { timeout: 5000 })
}, 60_000)

test('retry turn: failed last turn shows retry button and runs /retry', async () => {
  const app = await open('./src/spikes/retry-turn-app.tsx')
  await app.setViewport(1100, 760)
  await app.waitUntil(() => app.layout('id:retry-turn-action') !== null, { timeout: 20000 })
  expect(app.texts()).toContain('重试这一轮')
  await app.press('id:retry-turn-action')
  await app.waitUntil(() => app.texts().includes('/retry'), { timeout: 5000 })
}, 60_000)
