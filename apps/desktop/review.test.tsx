import { expect, open, test } from 'nsh/test'

/*
 * 审查坞：工具栏、右侧树 240、打开文件出 diff。
 */

test('review dock toolbar tree diff', async () => {
  const app = await open('./src/spikes/review-app.tsx')
  await app.setViewport(560, 800)
  await app.waitUntil(() => app.layout('id:review-file-src/a.ts') !== null, { timeout: 10000 })
  expect(app.texts().some((text) => text.includes('未提交'))).toBe(true)

  /* 树默认收起（review-store 的 treeOpen: false），由工具条那枚「变更文件树」开合。 */
  await app.press('id:review-toggle-tree')
  await app.waitUntil(() => app.layout('id:review-tree-src/a.ts') !== null, { timeout: 5000 })
  expect(app.layout('id:review-tree')).toMatchObject({ width: 240 })

  await app.press('id:review-file-src/a.ts')
  await app.waitUntil(() => app.layout('id:review-diff-src/a.ts') !== null, { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('const a = 2')), { timeout: 5000 })

  await app.press('label:比较基准')
  await app.waitUntil(() => app.texts().some((text) => text.includes('已暂存')), { timeout: 5000 })
}, 60_000)
