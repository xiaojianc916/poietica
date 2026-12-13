import { expect, open, test } from 'nsh/test'

/*
 * 侧栏右键菜单：置顶/归档/删除三条动作落到夹具的回调上。
 */

test('thread context menu actions', async () => {
  const app = await open('./src/spikes/sidebar-app.tsx')
  await app.setViewport(320, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('第一条对话')), { timeout: 10000 })

  await app.rightClick('id:thread-a')
  await app.waitUntil(() => app.texts().some((text) => text.includes('置顶')), { timeout: 5000 })
  await app.press('id:thread-menu-rename')
  await app.waitUntil(() => app.layout('id:thread-rename-dialog') !== null, { timeout: 5000 })
  await app.press('id:thread-rename-cancel')
  await app.waitUntil(() => app.layout('id:thread-rename-dialog') === null, { timeout: 5000 })

  await app.rightClick('id:thread-a')
  await app.waitUntil(() => app.texts().some((text) => text.includes('置顶')), { timeout: 5000 })
  await app.press('id:thread-menu-pin')
  await app.waitUntil(() => app.texts().some((text) => text.includes('pin a true')), { timeout: 5000 })

  await app.rightClick('id:thread-b')
  await app.waitUntil(() => app.texts().some((text) => text.includes('归档')), { timeout: 5000 })
  await app.press('id:thread-menu-archive')
  await app.waitUntil(() => app.texts().some((text) => text.includes('archive b')), { timeout: 5000 })

  await app.rightClick('id:thread-b')
  await app.waitUntil(() => app.texts().some((text) => text.includes('删除')), { timeout: 5000 })
  await app.press('id:thread-menu-delete')
  await app.waitUntil(() => app.texts().some((text) => text.includes('delete b')), { timeout: 5000 })

  expect(true).toBe(true)
}, 60_000)
