import { expect, open, test } from 'nsh/test'

/* 对话页头标题菜单：六条动作、置顶词随状态翻转、点标题就地改名。 */

test('thread title menu rows and actions', async () => {
  const app = await open('./src/spikes/thread-menu-app.tsx')
  await app.setViewport(520, 260)
  await app.waitUntil(() => app.texts().some((text) => text.includes('入口页排版与项目引用')), { timeout: 10000 })

  await app.press('label:对话操作')
  await app.waitUntil(() => app.texts().some((text) => text.includes('置顶会话')), { timeout: 5000 })
  const opened = app.texts().join(' | ')
  expect(opened).toContain('置顶会话')
  expect(opened).toContain('重命名')
  expect(opened).toContain('导出会话')
  expect(opened).toContain('复制会话链接')
  expect(opened).toContain('复制 Session ID')
  expect(opened).toContain('创建定时任务')
  const shot = await app.screenshot('.artifacts/pixel/nsh-thread-title-menu.png')
  expect(shot.byteLength).toBeGreaterThan(0)

  await app.press('text:置顶会话')
  await app.waitUntil(() => app.texts().some((text) => text.includes('pin true')), { timeout: 5000 })

  await app.press('label:对话操作')
  await app.waitUntil(() => app.texts().some((text) => text.includes('取消置顶')), { timeout: 5000 })
  await app.press('text:复制会话链接')
  await app.waitUntil(() => app.texts().some((text) => text.includes('share')), { timeout: 5000 })

  await app.press('label:对话操作')
  await app.waitUntil(() => app.texts().some((text) => text.includes('复制 Session ID')), { timeout: 5000 })
  await app.press('text:复制 Session ID')
  await app.waitUntil(() => app.texts().some((text) => text.includes('copy-session')), { timeout: 5000 })

  await app.press('label:对话操作')
  await app.waitUntil(() => app.texts().some((text) => text.includes('导出会话')), { timeout: 5000 })
  await app.press('text:导出会话')
  await app.waitUntil(() => app.texts().some((text) => text.includes('export')), { timeout: 5000 })

  await app.press('label:对话操作')
  await app.waitUntil(() => app.texts().some((text) => text.includes('创建定时任务')), { timeout: 5000 })
  await app.press('text:创建定时任务')
  await app.waitUntil(() => app.texts().some((text) => text.includes('automation')), { timeout: 5000 })

  /* 菜单里的「重命名」也进同一只就地编辑框。 */
  await app.press('label:对话操作')
  await app.waitUntil(() => app.texts().some((text) => text.includes('重命名')), { timeout: 5000 })
  await app.press('text:重命名')
  await app.wait(200)
  expect(app.layout('id:thread-title-rename')).not.toBeNull()
  await app.keyboard.press('mod+a')
  await app.type('id:thread-title-rename', '菜单改名')
  await app.submit('id:thread-title-rename')
  await app.waitUntil(() => app.texts().some((text) => text.includes('rename 菜单改名')), { timeout: 5000 })
}, 60_000)

test('thread title click renames in place', async () => {
  const app = await open('./src/spikes/thread-menu-app.tsx')
  await app.setViewport(520, 260)
  await app.waitUntil(() => app.texts().some((text) => text.includes('入口页排版与项目引用')), { timeout: 10000 })

  await app.press('label:重命名对话')
  await app.wait(200)
  expect(app.layout('id:thread-title-rename')).not.toBeNull()
  await app.keyboard.press('mod+a')
  await app.type('id:thread-title-rename', '新的标题')
  await app.waitUntil(() => app.value('id:thread-title-rename') === '新的标题', { timeout: 5000 })
  await app.submit('id:thread-title-rename')
  await app.waitUntil(() => app.texts().some((text) => text.includes('rename 新的标题')), { timeout: 5000 })
  expect(app.texts()).toContain('新的标题')
  expect(app.layout('id:thread-title-rename')).toBeNull()
}, 60_000)

test('a rename request from the command table opens the same inline editor', async () => {
  const app = await open('./src/spikes/thread-menu-app.tsx')
  await app.setViewport(520, 260)
  await app.waitUntil(() => app.texts().some((text) => text.includes('入口页排版与项目引用')), { timeout: 10000 })
  expect(app.layout('id:thread-title-rename')).toBeNull()
  await app.press('id:thread-menu-request-rename')
  await app.waitUntil(() => app.layout('id:thread-title-rename') !== null, { timeout: 5000 })
  expect(app.value('id:thread-title-rename')).toBe('入口页排版与项目引用')
  await app.keyboard.press('mod+a')
  await app.type('id:thread-title-rename', '快捷键改名')
  await app.submit('id:thread-title-rename')
  await app.waitUntil(() => app.texts().some((text) => text.includes('rename 快捷键改名')), { timeout: 5000 })
  expect(app.layout('id:thread-title-rename')).toBeNull()
}, 60_000)

test('thread title shimmers while it is being generated', async () => {
  const app = await open('./src/spikes/thread-menu-app.tsx')
  await app.setViewport(520, 260)
  await app.waitUntil(() => app.texts().some((text) => text.includes('入口页排版与项目引用')), { timeout: 10000 })
  await app.press('id:thread-menu-titling-toggle')
  await app.waitUntil(() => app.texts().some((text) => text.includes('正在生成标题…')), { timeout: 5000 })
  expect(app.texts().some((text) => text.includes('titling=on'))).toBe(true)
  await app.wait(500)
  const before = await app.screenshot('.artifacts/pixel/nsh-thread-title-titling-a.png')
  await app.wait(900)
  const after = await app.screenshot('.artifacts/pixel/nsh-thread-title-titling-b.png')
  expect(Array.from(before).join(',')).not.toBe(Array.from(after).join(','))
  await app.press('id:thread-menu-titling-toggle')
  await app.waitUntil(() => app.texts().some((text) => text.includes('入口页排版与项目引用')), { timeout: 5000 })
}, 60_000)
