import { expect, open, test } from 'nsh/test'

/*
 * 设置四页：授权管理（列表 + 撤销）、已归档（行 + 取消归档）、存储（总量与账）、关于（版本与引擎状态）。
 */

test('settings pages', async () => {
  const app = await open('./src/spikes/settings-app.tsx')
  await app.setViewport(800, 900)

  await app.waitUntil(() => app.texts().some((text) => text.includes('bash')), { timeout: 10000 })
  expect(app.texts().join(' | ')).toContain('会话 abcdef012345')
  await app.press('id:policy-grant-g1 >> text:撤销')
  await app.waitUntil(() => app.texts().some((text) => text.includes('已撤销 bash 的放行')), { timeout: 5000 })

  await app.press('id:fixture-archived')
  await app.waitUntil(() => app.texts().some((text) => text.includes('入口页排版与项目引用')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('POIETICA · 2 个聊天')
  await app.press('id:archived-t1 >> text:取消归档')
  await app.waitUntil(() => app.texts().join(' | ').includes('POIETICA · 1 个聊天'), { timeout: 5000 })

  await app.press('id:fixture-storage')
  await app.waitUntil(() => app.texts().some((text) => text.includes('总占用')), { timeout: 5000 })
  const storageText = app.texts().join(' | ')
  expect(storageText).toContain('聊天')
  expect(storageText).toContain('Agent 数据')
  expect(storageText).not.toContain('内置工具')
  await app.press('text:清除缓存')
  await app.waitUntil(() => app.texts().join(' | ').includes('cache'), { timeout: 5000 })

  await app.press('id:fixture-about')
  await app.waitUntil(() => app.texts().some((text) => text.includes('Version')), { timeout: 5000 })
  const aboutText = app.texts().join(' | ')
  expect(aboutText).toContain('nsh')
  expect(aboutText).toContain('已就绪')
  expect(aboutText).toContain('本地优先')
}, 60_000)
