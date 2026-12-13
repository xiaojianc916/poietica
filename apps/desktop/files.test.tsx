import { expect, open, test } from 'nsh/test'

/*
 * 文件坞：目录树一格 + 预览一格（DOM 的 files.tree / files.viewer 两个格）。
 * 树行 28 高、缩进 16 一档；点文件在预览格里读出正文。
 */

test('files dock tree and preview', async () => {
  const app = await open('./src/spikes/files-app.tsx')
  await app.setViewport(560, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('README.md')), { timeout: 10000 })
  expect(app.layout('id:files-dock')).toMatchObject({ width: 280 })
  /* 树行 28 高（file-tree.tsx 的 ROW_PX）。 */
  expect(app.layout('id:tree-src')).toMatchObject({ height: 28 })

  await app.press('id:tree-src')
  await app.waitUntil(() => app.texts().some((text) => text.includes('main.ts')), { timeout: 5000 })

  await app.press('id:tree-src/main.ts')
  await app.waitUntil(() => app.texts().some((text) => text.includes('export const answer = 42')), { timeout: 5000 })
  expect(app.texts().some((text) => text.includes('src/main.ts'))).toBe(true)

  await app.press('id:tree-README.md')
  await app.waitUntil(() => app.texts().some((text) => text.includes('// README.md')), { timeout: 5000 })
}, 60_000)
