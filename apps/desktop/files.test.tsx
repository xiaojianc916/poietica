import { expect, open, test } from 'nsh/test'

/*
 * 文件坞：左树 240、右预览；展开目录与选文件。
 */

test('files dock tree and preview', async () => {
  const app = await open('./src/spikes/files-app.tsx')
  await app.setViewport(560, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('README.md')), { timeout: 10000 })
  expect(app.layout('id:files-tree')).toMatchObject({ width: 240 })

  await app.press('id:tree-src')
  await app.waitUntil(() => app.texts().some((text) => text.includes('main.ts')), { timeout: 5000 })

  await app.press('id:tree-src/main.ts')
  await app.waitUntil(() => app.texts().some((text) => text.includes('export const answer = 42')), { timeout: 5000 })
  expect(app.texts().some((text) => text.includes('src/main.ts'))).toBe(true)

  await app.press('id:tree-README.md')
  await app.waitUntil(() => app.texts().some((text) => text.includes('// README.md')), { timeout: 5000 })
}, 60_000)
