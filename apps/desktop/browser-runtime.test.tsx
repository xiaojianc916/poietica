import { expect, open, test } from 'nsh/test'

/*
 * 浏览器运行时状态：导航是否可后退/前进、编辑地址草稿不被导航覆盖、刷新/停止标志、
 * 关闭带 URL 的标签进最近关闭环、重开恢复地址与标题。夹具在 src/spikes/browser-runtime-app.tsx。
 */

function stateOf(app: Awaited<ReturnType<typeof open>>): string {
  return app.texts().find((text) => text === 'no-tab' || text.includes('|')) ?? ''
}

test('browser runtime navigation flags, draft protection, reload/stop and recently closed', async () => {
  const app = await open('./src/spikes/browser-runtime-app.tsx')
  await app.setViewport(900, 500)
  await app.waitUntil(() => app.texts().includes('no-tab'), { timeout: 10000 })

  await app.press('id:probe-new')
  await app.waitUntil(() => stateOf(app).includes('browser-1|'), { timeout: 5000 })
  expect(stateOf(app)).toContain('loading=false|back=false|forward=false|editing=false')

  /* 提交地址：补协议、进入装载中，标题先取域名。 */
  await app.press('id:probe-go-sample')
  await app.waitUntil(() => stateOf(app).includes('https://example.org|'), { timeout: 5000 })
  expect(stateOf(app)).toContain('address=https://example.org|url=https://example.org|title=example.org|loading=true')

  /* 导航回报：前后退标志与标题跟随。 */
  await app.press('id:probe-nav-back')
  await app.waitUntil(() => stateOf(app).includes('页面 A'), { timeout: 5000 })
  expect(stateOf(app)).toContain('url=https://example.org/a|')
  expect(stateOf(app)).toContain('loading=false|back=true|forward=false')

  await app.press('id:probe-nav-forward')
  await app.waitUntil(() => stateOf(app).includes('页面 B'), { timeout: 5000 })
  expect(stateOf(app)).toContain('loading=false|back=true|forward=true')

  /* 地址栏编辑中：导航回报不覆盖草稿；结束编辑后退回已提交 URL。 */
  await app.press('id:probe-edit-start')
  await app.waitUntil(() => stateOf(app).includes('address=draft.example|'), { timeout: 5000 })
  await app.press('id:probe-nav-during-edit')
  await app.waitUntil(() => stateOf(app).includes('重定向结果'), { timeout: 5000 })
  expect(stateOf(app)).toContain('address=draft.example|url=https://example.org/redirect|')
  await app.press('id:probe-edit-end')
  await app.waitUntil(() => stateOf(app).includes('address=https://example.org/redirect|'), { timeout: 5000 })

  /* 刷新/停止只动加载态。 */
  await app.press('id:probe-reload')
  await app.waitUntil(() => stateOf(app).includes('loading=true'), { timeout: 5000 })
  await app.press('id:probe-stop')
  await app.waitUntil(() => stateOf(app).includes('loading=false'), { timeout: 5000 })

  /* 关闭带 URL 的标签记入最近关闭；空白标签不进。 */
  await app.press('id:probe-close-active')
  await app.waitUntil(() => stateOf(app) === 'no-tab', { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('重定向结果@https://example.org/redirect')), {
    timeout: 5000,
  })

  await app.press('id:probe-new')
  await app.waitUntil(() => stateOf(app).includes('browser-2|'), { timeout: 5000 })
  await app.press('id:probe-close-active')
  await app.waitUntil(() => stateOf(app) === 'no-tab', { timeout: 5000 })
  const recent = app.texts().find((text) => text.includes('@')) ?? ''
  expect(recent).not.toContain('新标签页@')

  await app.press('id:probe-reopen')
  await app.waitUntil(() => stateOf(app).includes('https://example.org/redirect|'), { timeout: 5000 })
  expect(stateOf(app)).toContain('title=重定向结果')
}, 60_000)
