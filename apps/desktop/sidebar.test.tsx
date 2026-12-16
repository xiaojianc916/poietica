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

test('thread view options filter archived and flatten groups', async () => {
  const app = await open('./src/spikes/sidebar-app.tsx')
  await app.setViewport(320, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('第一条对话')), { timeout: 10000 })

  /* 默认隐藏已归档（原版 ARCHIVED_FILTER.hide），空项目仍留在按工作区分组里。 */
  expect(app.texts().join(' | ')).not.toContain('已归档对话')
  expect(app.layout('id:workspace-w2')).not.toBeNull()

  await app.press('label:视图选项')
  await app.waitUntil(() => app.texts().some((text) => text.includes('筛选会话')), { timeout: 5000 })
  const menuText = app.texts().join(' | ')
  expect(menuText).toContain('分组方式')
  expect(menuText).toContain('隐藏已归档')
  expect(menuText).toContain('全部对话（显示已归档）')
  expect(menuText).toContain('仅显示已归档')
  const shot = await app.screenshot('.artifacts/pixel/nsh-sidebar-view-options.png')
  expect(shot.byteLength).toBeGreaterThan(0)

  await app.press('text:全部对话（显示已归档）')
  await app.waitUntil(() => app.texts().some((text) => text.includes('已归档对话')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('第一条对话')

  await app.press('label:视图选项')
  await app.waitUntil(() => app.texts().some((text) => text.includes('仅显示已归档')), { timeout: 5000 })
  await app.press('text:仅显示已归档')
  await app.waitUntil(() => !app.texts().some((text) => text.includes('第一条对话')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('已归档对话')

  await app.press('label:视图选项')
  await app.waitUntil(() => app.texts().some((text) => text.includes('隐藏已归档')), { timeout: 5000 })
  await app.press('text:隐藏已归档')
  await app.waitUntil(() => !app.texts().some((text) => text.includes('已归档对话')), { timeout: 5000 })

  /* 单列表：合掉工作区组头，只留一列。 */
  await app.press('label:视图选项')
  await app.waitUntil(() => app.texts().some((text) => text.includes('单列表')), { timeout: 5000 })
  await app.press('text:单列表')
  await app.waitUntil(() => app.layout('id:workspace-w1') === null, { timeout: 5000 })
  expect(app.layout('id:workspace-w2')).toBeNull()
  expect(app.texts().join(' | ')).toContain('第二条对话')
}, 60_000)

test('thread row hover actions pin and archive', async () => {
  const app = await open('./src/spikes/sidebar-app.tsx')
  await app.setViewport(320, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('第一条对话')), { timeout: 10000 })

  await app.hover('id:thread-a')
  await app.waitUntil(() => app.accessibility('label:固定') !== null, { timeout: 5000 })
  await app.press('label:固定')
  await app.waitUntil(() => app.texts().some((text) => text.includes('pin a true')), { timeout: 5000 })

  await app.hover('id:thread-b')
  await app.waitUntil(() => app.accessibility('label:归档') !== null, { timeout: 5000 })
  await app.press('label:归档')
  await app.waitUntil(() => app.texts().some((text) => text.includes('archive b')), { timeout: 5000 })
}, 60_000)

test('automation nav row shows the enabled count at the trailing edge', async () => {
  const app = await open('./src/spikes/sidebar-app.tsx')
  await app.setViewport(320, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('第一条对话')), { timeout: 10000 })

  const nav = app.layout('id:nav-automations')
  const count = app.layout('id:nav-count-automations')
  expect(nav).not.toBeNull()
  expect(count).not.toBeNull()
  if (nav !== null && count !== null) {
    expect(count.x).toBeGreaterThan(nav.x + nav.width / 2)
    expect(count.y).toBeGreaterThanOrEqual(nav.y)
  }
  expect(app.texts()).toContain('2')
}, 60_000)

test('thread rows show pending, running and automation marks', async () => {
  const app = await open('./src/spikes/sidebar-app.tsx')
  await app.setViewport(320, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('等待审批的对话')), { timeout: 10000 })

  /* 待答：[Warning dot] + 行尾短标签；短标签替换相对时间。 */
  expect(app.accessibility('label:等待审批')?.label).toBe('等待审批')
  const texts = app.texts().join(' | ')
  expect(texts).toContain('待审批')
  expect(texts).not.toContain('1 分钟前')

  /* 运行中：环；定时任务来历：闹钟。 */
  expect(app.accessibility('label:进行中')?.label).toBe('进行中')
  expect(app.accessibility('label:定时任务')?.label).toBe('定时任务')
  expect(app.accessibility('label:已完成，尚未查看')?.label).toBe('已完成，尚未查看')

  const shot = await app.screenshot('.artifacts/pixel/nsh-sidebar-thread-status.png')
  expect(shot.byteLength).toBeGreaterThan(0)
}, 60_000)

test('workspace header creates a thread in that project and asks to remove it', async () => {
  const app = await open('./src/spikes/sidebar-app.tsx')
  await app.setViewport(320, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('第一条对话')), { timeout: 10000 })

  /* 组内新建只在组头被介入时出现；点它上报 workspace id（不是 ID）。 */
  await app.hover('id:workspace-w1')
  await app.waitUntil(() => app.accessibility('label:在poietica中新建对话') !== null, { timeout: 5000 })
  await app.press('id:workspace-create-w1')
  await app.waitUntil(() => app.texts().some((text) => text.includes('new-in w1')), { timeout: 5000 })

  await app.hover('id:workspace-w1')
  await app.waitUntil(() => app.accessibility('label:项目操作：poietica') !== null, { timeout: 5000 })
  await app.press('label:项目操作：poietica')
  await app.waitUntil(() => app.texts().some((text) => text.includes('删除项目')), { timeout: 5000 })
  await app.press('id:workspace-remove-w1')
  await app.waitUntil(() => app.texts().some((text) => text.includes('remove-workspace w1')), { timeout: 5000 })
}, 60_000)
