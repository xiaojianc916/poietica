import { expect, open, test } from 'nsh/test'

/*
 * M2：真实外壳与入口页。真实窗口目标才能产出 PNG；headless 只校验布局与文本。
 */

test('shell geometry', async () => {
  const app = await open('./App.tsx')

  expect(app.texts()).toContain('新建对话')
  expect(app.texts()).toContain('项目')
  expect(app.layout('id:chrome')).toMatchObject({ height: 36 })
  expect(app.layout('id:sidebar')).toMatchObject({ width: 280 })
  expect(app.layout('id:window-minimize')).toMatchObject({ width: 44, height: 36 })
  expect(app.layout('id:window-close')).toMatchObject({ width: 48, height: 36 })
})

test('keymap shortcuts open settings and return to a new conversation', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('还没有配置任何模型服务商')), {
    timeout: 40000,
  })

  /* 默认键位 Ctrl+, 打开设置；键位页里改过的 override 也走同一条绑定。 */
  await app.keyboard.press('mod+,')
  await app.waitUntil(() => app.layout('id:settings-general') !== null, { timeout: 10000 })
  expect(app.layout('id:settings-nav')).not.toBeNull()

  await app.keyboard.press('mod+n')
  await app.waitUntil(() => app.layout('id:home') !== null, { timeout: 10000 })
}, 120_000)

test('feature pages navigate', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('还没有配置任何模型服务商')), {
    timeout: 40000,
  })

  /* 菜单有时落在工作区表刷新的一帧里（重挂载会把刚打开的菜单收掉）：按到开为止，最多三次。 */
  let menuOpen = false
  for (let attempt = 0; attempt < 3 && !menuOpen; attempt += 1) {
    await app.press('label:切换项目')
    menuOpen = await app
      .waitUntil(() => app.texts().some((text) => text.includes('新建项目')), { timeout: 3000 })
      .then(() => true)
      .catch(() => false)
  }
  expect(menuOpen).toBe(true)
  await app.keyboard.press('Escape')

  await app.press('label:设置')
  await app.waitUntil(() => app.layout('id:settings-general') !== null, { timeout: 10000 })
  expect(app.layout('id:settings-nav')).not.toBeNull()
  await app.setViewport(1280, 800)
  const settingsShot = await app.screenshot('.artifacts/pixel/nsh-settings-general.png')
  expect(settingsShot.byteLength).toBeGreaterThan(0)

  await app.press('id:settings-page-models.catalog')
  await app.waitUntil(() => app.layout('id:models-page') !== null, { timeout: 10000 })
  const modelsShot = await app.screenshot('.artifacts/pixel/nsh-settings-models.png')
  expect(modelsShot.byteLength).toBeGreaterThan(0)

  await app.press('id:settings-page-preferences.keymap')
  await app.waitUntil(() => app.layout('id:settings-keymap') !== null, { timeout: 10000 })
  expect(app.texts()).toContain('停止运行')
  expect(app.texts()).toContain('打开改动面板')
  expect(app.texts()).toContain('打开数据文件夹')
  expect(app.texts()).toContain('为当前项目创建隔离副本')
  expect(app.texts()).toContain('聚焦输入框')
  expect(app.texts()).toContain('重命名对话')
  expect(app.texts()).toContain('分支对话')
  expect(app.texts()).toContain('提交改动')
  expect(app.texts()).toContain('从文件夹安装技能')
  expect(app.texts()).toContain('从 zip 安装技能')
  expect(app.texts()).toContain('新建浏览器标签页')
  expect(app.texts()).toContain('聚焦地址栏')
  await app.press('id:keymap-record-conversation.newThread')
  await app.waitUntil(() => app.texts().some((text) => text.includes('按下按键…')), { timeout: 5000 })
  await app.press('id:keymap-record-conversation.newThread')

  await app.press('id:settings-page-usage.overview')
  await app.waitUntil(() => app.texts().some((text) => text.includes('概览')), { timeout: 10000 })
  expect(app.layout('id:usage-page')).not.toBeNull()
  const usageShot = await app.screenshot('.artifacts/pixel/nsh-settings-usage.png')
  expect(usageShot.byteLength).toBeGreaterThan(0)

  await app.press('id:settings-page-agent-settings.memory')
  await app.waitUntil(() => app.layout('id:agent-settings-memory') !== null, { timeout: 10000 })
  await app.press('id:settings-page-agent-settings.persona')
  await app.waitUntil(() => app.layout('id:agent-settings-persona') !== null, { timeout: 10000 })
  await app.press('id:settings-page-agent-settings.capabilities')
  await app.waitUntil(() => app.layout('id:agent-settings-capabilities') !== null, { timeout: 10000 })
  expect(app.texts().join(' | ')).toContain('电脑操控')

  await app.press('id:settings-page-workbuddy.accounts')
  await app.waitUntil(() => app.layout('id:settings-workbuddy') !== null, { timeout: 10000 })
  await app.press('id:settings-page-extensions.skills')
  await app.waitUntil(() => app.layout('id:settings-skills') !== null, { timeout: 10000 })
  await app.press('id:settings-page-extensions.mcp')
  await app.waitUntil(() => app.layout('id:settings-mcp') !== null, { timeout: 10000 })
  await app.press('id:settings-page-conversation.archived')
  await app.waitUntil(() => app.layout('id:settings-archived') !== null, { timeout: 10000 })
  await app.press('id:settings-page-policy.grants')
  await app.waitUntil(() => app.layout('id:policy-grants') !== null, { timeout: 10000 })
  await app.press('id:settings-page-platform.storage')
  await app.waitUntil(() => app.layout('id:settings-storage') !== null, { timeout: 10000 })
  await app.press('id:settings-page-platform.about')
  await app.waitUntil(() => app.layout('id:settings-about') !== null, { timeout: 10000 })
  expect(app.texts().join(' | ')).toContain('Poietica')

  await app.press('id:settings-back')
  await app.waitUntil(() => app.layout('id:home') !== null, { timeout: 10000 })

  await app.press('id:nav-automations')
  await app.waitUntil(() => app.layout('id:automations-page') !== null, { timeout: 10000 })

  await app.press('id:nav-review')
  await app.waitUntil(
    () =>
      app.layout('id:review-page') !== null ||
      app.texts().some((text) => text.includes('先添加一个工作区') || text.includes('还没有工作区')),
    { timeout: 10000 },
  )

  await app.press('label:添加工作区')
  await app.waitUntil(() => app.texts().some((text) => text.includes('输入项目文件夹的绝对路径')), { timeout: 5000 })
}, 120_000)

test('home screenshot', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('还没有配置任何模型服务商')), {
    timeout: 40000,
  })
  /* 控件表另走一条路（controls.draft）：等工具栏真的画出来再拍，否则截到的是首帧空工具栏。 */
  await app.waitUntil(() => app.layout('id:composer-posture') !== null, { timeout: 10000 })
  const png = await app.screenshot('.artifacts/pixel/nsh-home-light.png')
  expect(png.byteLength).toBeGreaterThan(0)
})

test('home dark screenshot', async () => {
  const app = await open('./App.tsx')
  await app.setViewport(1280, 800)
  await app.setColorScheme('dark')
  await app.wait(300)
  await app.waitUntil(() => app.texts().some((text) => text.includes('还没有配置任何模型服务商')), {
    timeout: 40000,
  })
  await app.waitUntil(() => app.layout('id:composer-posture') !== null, { timeout: 10000 })
  const png = await app.screenshot('.artifacts/pixel/nsh-home-dark.png')
  expect(png.byteLength).toBeGreaterThan(0)
})
