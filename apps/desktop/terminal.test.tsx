import { expect, open, test } from 'nsh/test'

test('terminal dock opens, adds, switches and closes tabs through one persistent runtime', async () => {
  const app = await open('./src/spikes/terminal-live-app.tsx')
  await app.setViewport(900, 600)
  await app.waitUntil(() => app.layout('id:terminal-dock') !== null, { timeout: 15000 })
  await app.waitUntil(() => app.layout('id:terminal-tab-terminal-1') !== null, { timeout: 15000 })
  expect(app.texts()).toContain('终端 1')

  /* 真实 ConPTY：shell 能收键盘输入并把输出回传（管道会话没有伪终端控制台）。 */
  await app.press('id:terminal-send-echo')
  await app.waitUntil(() => app.texts().some((text) => text.includes('POIETICA_PTY_OK')), { timeout: 15000 })
  expect(app.texts().join(' | ')).not.toContain('无法启动终端')
  await app.press('id:terminal-resize')

  /* 加号新建第二枚标签并切到它；两个标签同时在栏上。 */
  await app.press('id:terminal-new')
  await app.waitUntil(() => app.layout('id:terminal-tab-terminal-2') !== null, { timeout: 10000 })
  expect(app.texts()).toContain('终端 2')
  expect(app.layout('id:terminal-tab-terminal-1')).not.toBeNull()

  /* 面板整块卸掉再挂回（等价于切走右坞标签）：会话不随面板销毁，两个标签还在。 */
  await app.press('id:terminal-toggle-panel')
  await app.waitUntil(() => app.layout('id:terminal-hidden') !== null, { timeout: 10000 })
  expect(app.layout('id:terminal-tab-terminal-2')).toBeNull()
  await app.press('id:terminal-toggle-panel')
  await app.waitUntil(() => app.layout('id:terminal-tab-terminal-2') !== null, { timeout: 10000 })
  expect(app.layout('id:terminal-tab-terminal-1')).not.toBeNull()

  /* 切回第一枚，再关掉第二枚；关闭的是后台标签，当前停在第一枚。 */
  await app.press('id:terminal-tab-terminal-1')
  await app.press('id:terminal-close-terminal-2')
  await app.waitUntil(() => app.layout('id:terminal-tab-terminal-2') === null, { timeout: 10000 })
  expect(app.layout('id:terminal-tab-terminal-1')).not.toBeNull()
  expect(app.texts()).toContain('终端 1')
  expect(app.texts()).not.toContain('终端 2')
}, 60_000)
