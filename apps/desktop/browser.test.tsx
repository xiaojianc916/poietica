import { expect, open, test } from 'nsh/test'

test('browser tabs keep independent address drafts across switches and unmounts', async () => {
  const app = await open('./src/spikes/browser-live-app.tsx')
  await app.setViewport(900, 620)
  await app.waitUntil(() => app.layout('id:browser-page') !== null, { timeout: 10000 })
  await app.waitUntil(() => app.layout('id:dock-tab-browser-1') !== null, { timeout: 10000 })
  expect(app.value('id:browser-address')).toBe('')

  /* agent 驱动流光环：默认不画，driven 打开后铺满视口占位（3px 内缩让出页面的边），关掉即退场。 */
  expect(app.layout('id:browser-agent-ring')).toBeNull()
  await app.press('id:browser-drive-toggle')
  await app.waitUntil(() => app.layout('id:browser-agent-ring') !== null, { timeout: 5000 })
  expect(app.layout('id:browser-agent-ring')).toMatchObject(app.layout('id:browser-viewport') ?? {})
  const ringShot = await app.screenshot('.artifacts/pixel/nsh-browser-agent-ring.png')
  expect(ringShot.byteLength).toBeGreaterThan(0)
  /* 两道波光沿周长走：隔一小段再截一帧，环上的像素必须变了（静止描边不算流光）。 */
  await app.wait(350)
  const ringLater = await app.screenshot(null)
  expect(ringLater.some((byte, index) => byte !== ringShot[index])).toBe(true)
  await app.press('id:browser-drive-toggle')
  await app.waitUntil(() => app.layout('id:browser-agent-ring') === null, { timeout: 5000 })

  await app.press('id:dock-new-tab-trigger')
  await app.waitUntil(() => app.layout('id:dock-new-browser') !== null, { timeout: 5000 })
  await app.press('id:dock-new-browser')
  await app.waitUntil(() => app.layout('id:dock-tab-browser-2') !== null, { timeout: 5000 })
  expect(app.layout('id:dock-tab-browser-1')).not.toBeNull()
  await app.type('id:browser-address', 'sample.org')
  expect(app.value('id:browser-address')).toBe('sample.org')

  /* 切回第一枚：地址草稿是它自己的空串；再回第二枚，草稿还在。 */
  await app.press('id:dock-tab-browser-1')
  await app.waitUntil(() => app.value('id:browser-address') === '', { timeout: 5000 })
  await app.press('id:dock-tab-browser-2')
  await app.waitUntil(() => app.value('id:browser-address') === 'sample.org', { timeout: 5000 })

  /* 等价于切走右坞格：整块卸掉再挂回，两枚标签与当前草稿都由运行时保住。 */
  await app.press('id:browser-toggle-panel')
  await app.waitUntil(() => app.layout('id:browser-hidden') !== null, { timeout: 5000 })
  expect(app.layout('id:dock-tab-browser-2')).toBeNull()
  await app.press('id:browser-toggle-panel')
  await app.waitUntil(() => app.layout('id:dock-tab-browser-2') !== null, { timeout: 5000 })
  expect(app.layout('id:dock-tab-browser-1')).not.toBeNull()
  await app.waitUntil(() => app.value('id:browser-address') === 'sample.org', { timeout: 5000 })

  /* 聚焦命令的请求没落到具体控件：直接发全局键盘，只有地址栏真有焦点才会收到字。 */
  await app.press('id:browser-request-focus')
  await app.wait(150)
  await app.keyboard.press('x')
  await app.waitUntil(() => (app.value('id:browser-address') ?? '').includes('x'), { timeout: 5000 })

  await app.press('id:dock-tab-close-browser-2')
  await app.waitUntil(() => app.layout('id:dock-tab-browser-2') === null, { timeout: 5000 })
  expect(app.layout('id:dock-tab-browser-1')).not.toBeNull()
  expect(app.value('id:browser-address')).toBe('')

  /* 关掉最后一枚浏览器标签：坞回到启动器，浏览器面板随之退场（标签不再画在页内第二条栏）。 */
  await app.press('id:dock-tab-close-browser-1')
  await app.waitUntil(() => app.layout('id:dock-launcher') !== null, { timeout: 5000 })
  expect(app.layout('id:browser-page')).toBeNull()
}, 60_000)

test('browser toolbar geometry, empty state and address submit', async () => {
  const app = await open('./src/spikes/browser-live-app.tsx')
  await app.setViewport(900, 620)
  await app.waitUntil(() => app.layout('id:browser-page') !== null, { timeout: 10000 })
  await app.waitUntil(() => app.layout('id:dock-tab-browser-1') !== null, { timeout: 10000 })

  /* 标签条归右坞：40 高原版标签条；空态文案与几何：原版「粘贴或输入 URL 以打开网页。」；按钮 24、地址栏 28 高。 */
  expect(app.layout('id:dock-tab-strip')).toMatchObject({ height: 40 })
  expect(app.texts().join(' | ')).toContain('粘贴或输入 URL 以打开网页。')
  expect(app.layout('id:browser-empty')).not.toBeNull()
  expect(app.layout('id:browser-back')).toMatchObject({ width: 24, height: 24 })
  expect(app.layout('id:browser-forward')).toMatchObject({ width: 24, height: 24 })
  expect(app.layout('id:browser-reload')).toMatchObject({ width: 24, height: 24 })
  expect(app.layout('id:browser-address')?.height).toBe(28)
  expect(app.accessibility('label:后退')?.disabled).toBe(true)
  expect(app.accessibility('label:前进')?.disabled).toBe(true)
  expect(app.accessibility('label:刷新')?.disabled).toBe(true)
  expect(app.layout('id:browser-pick')).toMatchObject({ width: 24, height: 24 })
  expect(app.accessibility('label:选择网页元素')?.disabled).toBe(true)

  /* 更多操作菜单：行清单与原版一致（命令全禁用），没有最近关闭时给占位行。 */
  await app.press('label:更多操作')
  await app.waitUntil(() => app.texts().some((text) => text.includes('在页面中查找')), { timeout: 5000 })
  const menuText = app.texts().join(' | ')
  expect(menuText).toContain('打印')
  expect(menuText).toContain('浏览器设置')
  expect(menuText).toContain('缩放')
  expect(app.texts()).toContain('100%')
  expect(menuText).toContain('没有最近关闭的标签页')

  /* 缩放行：档位 -3…5，100% → 120% → 100% 重置，菜单不因按缩放钮收起。 */
  await app.press('id:browser-zoom-in')
  await app.waitUntil(() => app.texts().some((text) => text.includes('120%')), { timeout: 5000 })
  await app.press('id:browser-zoom-out')
  await app.waitUntil(() => app.texts().some((text) => text.includes('100%')), { timeout: 5000 })
  await app.press('id:browser-zoom-in')
  await app.waitUntil(() => app.texts().some((text) => text.includes('120%')), { timeout: 5000 })
  await app.press('id:browser-zoom-reset')
  await app.waitUntil(() => app.texts().some((text) => text.includes('100%')), { timeout: 5000 })
  await app.press('id:browser-zoom-in')
  await app.waitUntil(() => app.texts().some((text) => text.includes('120%')), { timeout: 5000 })
  await app.keyboard.press('Escape')
  await app.waitUntil(() => !app.texts().some((text) => text.includes('在页面中查找')), { timeout: 5000 })

  /* 地址栏回车提交：去空白并按协议规范化后导航；空态退场。 */
  await app.type('id:browser-address', ' about:blank')
  await app.keyboard.press('Return')
  await app.waitUntil(() => app.value('id:browser-address') === 'about:blank', { timeout: 5000 })
  await app.waitUntil(() => app.layout('id:browser-empty') === null, { timeout: 5000 })
  await app.wait(100)
  expect(app.texts().join(' | ')).not.toContain('缩放没能应用')

  /* 页面加载完成后沿用该标签的 120% 档位，重置回 100%。 */
  await app.press('label:更多操作')
  await app.waitUntil(() => app.texts().some((text) => text.includes('120%')), { timeout: 5000 })
  await app.press('id:browser-zoom-reset')
  await app.waitUntil(() => app.texts().some((text) => text.includes('100%')), { timeout: 5000 })
  await app.keyboard.press('Escape')
}, 60_000)
