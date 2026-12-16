import { expect, open, test } from 'nsh/test'

/*
 * 对话里的定时任务工具卡：真实 ThreadSession + AutomationsSession + AutomationToolCard。
 * 覆盖折叠行文案/状态、任务卡展开面（标题、状态点、计划、元信息、接下来几次、两枚动作）、
 * 列表/运行记录/汇报、失败与已删除两态。夹具在 src/spikes/automation-tool-app.tsx。
 */

async function launch() {
  const app = await open('./src/spikes/automation-tool-app.tsx')
  await app.setViewport(1280, 900)
  await app.waitUntil(() => app.texts().some((text) => text.includes('创建了定时任务 · 每日 CI 巡检')), {
    timeout: 20000,
  })
  return app
}

test('automation tool card row line, status chips and error', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')

  expect(text()).toContain('创建了定时任务 · 每日 CI 巡检')
  expect(text()).toContain('列出了定时任务')
  expect(text()).toContain('启动了定时任务 · 每日 CI 巡检')
  expect(text()).toContain('删除定时任务失败')
  expect(text()).toContain('修改了定时任务 · 幽灵任务')
  expect(text()).toContain('正在创建定时任务 · 巡检')

  /* 行尾提示与胶囊：列表带数量、运行中给「进行中」、失败给「失败」与红色错误行。 */
  expect(text()).toContain('2\u00A0个')
  expect(text()).toContain('进行中')
  expect(text()).toContain('失败')
  expect(text()).toContain('定时任务运行中不能删除')

  /* 不可展开的两行（失败 / 运行中）没有箭头，也点不出展开面。 */
  expect(app.layout('id:automation-chevron-auto-fail')).toBeNull()
  expect(app.layout('id:automation-chevron-auto-running')).toBeNull()
  expect(app.layout('id:automation-chevron-auto-create')).not.toBeNull()

  /* 跑着的那条原地落定：文案换成「创建了」，进行中胶囊退场、箭头长出，点开就是任务卡。 */
  await app.press('id:fixture-complete-running')
  await app.waitUntil(() => text().includes('创建了定时任务 · 巡检'), { timeout: 5000 })
  await app.waitUntil(() => app.layout('id:automation-chevron-auto-running') !== null, { timeout: 5000 })
  expect(text()).not.toContain('正在创建定时任务 · 巡检')
  expect(text()).not.toContain('进行中')
  await app.press('id:automation-row-auto-running')
  await app.waitUntil(() => app.layout('id:automation-body-auto-running') !== null, { timeout: 5000 })
  expect(text()).toContain('巡检任务')
}, 60_000)

test('automation tool card expands into the task sheet and wires its actions', async () => {
  const app = await launch()

  await app.press('id:automation-row-auto-create')
  await app.waitUntil(() => app.layout('id:automation-body-auto-create') !== null, { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('已启用')), { timeout: 5000 })

  const expanded = () => app.texts().join(' | ')
  expect(expanded()).toContain('每日 CI 巡检')
  expect(expanded()).toContain('已启用')
  expect(expanded()).toContain('每工作日 09:00')
  expect(expanded()).toContain('下次 05-04 09:00')
  expect(expanded()).toContain('1小时后')
  expect(expanded()).toContain('检查 main 分支最近的 CI 失败')
  expect(expanded()).toContain('poietica')
  expect(expanded()).toContain('Claude Sonnet · 深度思考')
  expect(expanded()).toContain('每次新开')
  expect(expanded()).toContain('需要关注时')
  expect(expanded()).toContain('自动编辑')
  expect(expanded()).toContain('接下来 05-04 09:00 · 05-05 09:00 · 05-06 09:00')
  expect(expanded()).toContain('立即运行')
  expect(expanded()).toContain('打开任务')

  await app.press('id:automation-run-now-a1')
  await app.waitUntil(() => app.texts().some((text) => text.includes('run:a1')), { timeout: 5000 })
  await app.press('id:automation-open-a1')
  await app.waitUntil(() => app.texts().some((text) => text.includes('open:a1')), { timeout: 5000 })

  /* 再点一次折回去。 */
  await app.press('id:automation-row-auto-create')
  await app.waitUntil(() => app.layout('id:automation-body-auto-create') === null, { timeout: 5000 })
}, 60_000)

test('automation tool card list, run link and deleted task', async () => {
  const app = await launch()

  /* 列表：两行，点第二行进它自己的任务。 */
  await app.press('id:automation-row-auto-list')
  await app.waitUntil(() => app.layout('id:automation-body-auto-list') !== null, { timeout: 5000 })
  expect(app.texts()).toContain('发布简报')
  await app.press('id:automation-item-a2')
  await app.waitUntil(() => app.texts().some((text) => text.includes('open:a2')), { timeout: 5000 })

  /* 立即运行的行尾「查看这次运行」直达该次运行的对话。 */
  await app.press('id:automation-run-link-auto-run')
  await app.waitUntil(() => app.texts().some((text) => text.includes('thread:t9')), { timeout: 5000 })

  /* 目录里已经删掉的任务：展开面写「已删除」，不给动作。 */
  await app.press('id:automation-row-auto-ghost')
  await app.waitUntil(() => app.layout('id:automation-body-auto-ghost') !== null, { timeout: 5000 })
  expect(app.texts()).toContain('已删除')
  expect(app.layout('id:automation-run-now-ghost')).toBeNull()
  expect(app.layout('id:automation-open-ghost')).toBeNull()
}, 60_000)
