import { expect, open, test } from 'nsh/test'

/* 斜杠命令面板：三阶段（命令 / 选项 / 参数）、键盘选择、必填参数拦截与加号面板让位。 */

test('slash palette lists, filters, tabs into options and submits', async () => {
  const app = await open('./src/spikes/composer-slash-app.tsx')
  await app.setViewport(820, 800)

  await app.type('id:composer-editor', '/pl')
  await app.waitUntil(() => app.layout('id:composer-palette') !== null, { timeout: 5000 })
  expect(app.texts()).toContain('/plan')
  expect(app.texts()).not.toContain('/init')

  await app.keyboard.press('tab')
  await app.waitUntil(() => app.texts().some((text) => text.includes('开启')), { timeout: 5000 })
  expect(app.texts()).toContain('关闭')
  expect(app.layout('id:composer-palette')).not.toBeNull()

  await app.keyboard.press('enter')
  await app.waitUntil(() => app.texts().includes('send=/plan on|skills='), { timeout: 5000 })
  expect(app.layout('id:composer-palette')).toBeNull()
}, 60_000)

test('slash palette arrow navigation, choices and required arguments', async () => {
  const app = await open('./src/spikes/composer-slash-app.tsx')
  await app.setViewport(820, 800)

  await app.type('id:composer-editor', '/')
  await app.waitUntil(() => app.layout('id:composer-palette') !== null, { timeout: 5000 })
  const groups = app.texts().join(' | ')
  expect(groups).toContain('对话')
  expect(groups).toContain('模式')
  expect(groups).toContain('模型与推理')
  expect(groups).toContain('工作流')
  expect(groups).toContain('设置')
  expect(groups).toContain('关闭 ›')

  await app.keyboard.press('down')
  await app.keyboard.press('enter')
  await app.waitUntil(() => app.texts().includes('开启'), { timeout: 5000 })
  await app.keyboard.press('down')
  await app.keyboard.press('enter')
  await app.waitUntil(() => app.texts().includes('send=/plan off|skills='), { timeout: 5000 })

  await app.type('id:composer-editor', '/force')
  await app.waitUntil(() => app.texts().includes('让下一轮必须使用指定工具'), { timeout: 5000 })
  await app.keyboard.press('tab')
  await app.waitUntil(() => app.texts().includes('先写参数'), { timeout: 5000 })
  await app.keyboard.press('enter')
  await app.wait(200)
  expect(app.texts()).toContain('send=/plan off|skills=')

  await app.type('id:composer-editor', 'git')
  await app.waitUntil(() => app.texts().includes('回车执行'), { timeout: 5000 })
  await app.keyboard.press('enter')
  await app.waitUntil(() => app.texts().includes('send=/force git|skills='), { timeout: 5000 })

  await app.type('id:composer-editor', '/init')
  await app.waitUntil(() => app.texts().includes('为当前项目生成 AGENTS.md'), { timeout: 5000 })
  await app.keyboard.press('enter')
  await app.waitUntil(() => app.texts().includes('send=/init|skills='), { timeout: 5000 })
}, 60_000)

test('slash palette yields to plus palette after slash state is muted', async () => {
  const app = await open('./src/spikes/composer-slash-app.tsx')
  await app.setViewport(820, 800)

  await app.type('id:composer-editor', '/init')
  await app.waitUntil(() => app.layout('id:composer-palette') !== null, { timeout: 5000 })
  await app.press('id:composer-plus')
  await app.waitUntil(() => app.texts().includes('添加文件'), { timeout: 5000 })
  expect(app.texts()).toContain('添加文件')
  expect(app.texts()).not.toContain('为当前项目生成 AGENTS.md')
}, 60_000)

test('native command open requests reach context panel and model picker', async () => {
  const app = await open('./src/spikes/composer-slash-app.tsx')
  await app.setViewport(820, 800)

  await app.press('id:probe-context')
  await app.waitUntil(() => app.layout('id:context-gauge-panel') !== null, { timeout: 5000 })
  await app.keyboard.press('Escape')
  await app.waitUntil(() => app.layout('id:context-gauge-panel') === null, { timeout: 5000 })
  await app.press('id:probe-model')
  await app.waitUntil(() => app.layout('id:composer-model-list') !== null, { timeout: 5000 })
}, 60_000)
