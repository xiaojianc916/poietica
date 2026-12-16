import { expect, open, test } from 'nsh/test'

/*
 * 输入卡四个弹层的行为门禁：批准方式 / 模型档位 / 用量面板 / 项目与分支。
 * 每个都按触发器、按选项、断言结果，并出截图供像素对拍。
 */

test('composer toolbar geometry and popups', async () => {
  const app = await open('./src/spikes/composer-app.tsx')
  /* 800 高：与真实窗口同档，加号面板 290 高向上展开才装得下（460 的夹具会把它顶出窗口）。 */
  await app.setViewport(820, 800)

  /* 工具条三枚都在：批准方式、模型胶囊、用量圆环。 */
  expect(app.layout('id:composer-posture')).not.toBeNull()
  expect(app.layout('id:composer-model')).not.toBeNull()
  expect(app.layout('id:context-gauge-trigger')).not.toBeNull()
  expect(app.texts()).toContain('完全访问')
  expect(app.texts()).toContain('DeepSeek-V4.1-Flash')
  expect(app.texts()).toContain('Max')
  /* 发送键禁用态只换底色、不整颗变淡：原版 disabled 没有 opacity。 */
  expect(app.viewStyle('id:composer-submit')?.opacity).toBe(1)

  await app.screenshot('.artifacts/pixel/nsh-composer-light.png')

  /* 批准方式：点开三档、点「请求批准」，胶囊换字。 */
  await app.press('id:composer-posture')
  await app.waitUntil(() => app.texts().some((text) => text.includes('可不受限制地访问互联网')), { timeout: 5000 })
  await app.screenshot('.artifacts/pixel/nsh-composer-posture.png')
  await app.press('id:posture-option-manual')
  /*
   * 等弹层真的收掉再走下一步：菜单里那一行自己的标题也叫「请求批准」，拿它等会立刻成立，
   * 下一按就落在退场中的弹层上，把菜单关掉而不是打开模型页。
   */
  await app.waitUntil(() => !app.texts().some((text) => text.includes('可不受限制地访问互联网')), { timeout: 5000 })
  expect(app.texts()).toContain('请求批准')

  /* 模型档位：点开是档位页（蓝字 Max + 铁轨），点开头部进模型清单，选一个换模型。 */
  await app.press('id:composer-model')
  await app.waitUntil(() => app.layout('id:composer-model-rail') !== null, { timeout: 5000 })
  await app.screenshot('.artifacts/pixel/nsh-composer-level.png')
  /* 铁轨按住横拖：从中点向左拖到「快速」，再向右拖回「Max」。 */
  await app.drag('id:composer-model-rail', { x: -80 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('thought=fast')), { timeout: 5000 })
  await app.drag('id:composer-model-rail', { x: 80 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('thought=max')), { timeout: 5000 })
  await app.press('id:composer-model-head')
  await app.waitUntil(() => app.texts().some((text) => text.includes('MiniMax-M4')), { timeout: 5000 })
  /* 模型列表限高：不把 4 行的夹具撑满——有 maxHeight；真实的长名单在本例足够。 */
  expect(app.layout('id:composer-model-list')?.height ?? 0).toBeLessThanOrEqual(300)
  await app.screenshot('.artifacts/pixel/nsh-composer-models.png')
  await app.press('id:model-option-minimax/minimax-m4')
  /* 同理：清单里那一行也叫 MiniMax-M4，等菜单收掉再看胶囊上的字。 */
  await app.waitUntil(() => app.layout('id:composer-model-rail') === null, { timeout: 5000 })
  expect(app.texts()).toContain('MiniMax-M4')

  /* 用量面板：点圆环开面板，读五类构成与两行会话用量。 */
  await app.press('id:context-gauge-trigger')
  await app.waitUntil(() => app.layout('id:context-gauge-panel') !== null, { timeout: 5000 })
  const panelTexts = app.texts().join(' | ')
  expect(panelTexts).toContain('上下文已用')
  expect(panelTexts).toContain('系统提示词')
  expect(panelTexts).toContain('缓存命中率')
  await app.screenshot('.artifacts/pixel/nsh-composer-usage.png')
  await app.press('id:context-gauge-trigger')

  /* 项目菜单：点开、搜一下、选 poietica。 */
  await app.press('label:切换项目')
  await app.waitUntil(() => app.texts().some((text) => text.includes('新建项目')), { timeout: 5000 })
  await app.screenshot('.artifacts/pixel/nsh-composer-workspaces.png')
  await app.press('id:workspace-option-w2')
  await app.waitUntil(() => app.texts().some((text) => text.includes('workspace=w2')), { timeout: 5000 })

  /* 分支菜单：点开、搜 feature、创建并检出。 */
  await app.press('label:切换分支')
  await app.waitUntil(() => app.texts().some((text) => text.includes('创建并检出新分支')), { timeout: 5000 })
  await app.screenshot('.artifacts/pixel/nsh-composer-branches.png')
  await app.press('id:branch-option-feature/nsh-native')
  await app.waitUntil(() => app.texts().some((text) => text.includes('branch=feature/nsh-native')), { timeout: 5000 })

  /* 加号面板：添加 / 模式 / 技能 / MCP 四组，点「计划」把模式打开。 */
  await app.press('id:composer-plus')
  await app.waitUntil(() => app.layout('id:composer-palette') !== null, { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('添加文件')
  expect(app.texts().join(' | ')).toContain('计划')
  await app.screenshot('.artifacts/pixel/nsh-composer-palette.png')
  await app.press('id:palette-row-plan')
  await app.waitUntil(() => app.texts().some((text) => text.includes('plan=on')), { timeout: 5000 })
  /* 选上模式后工具条留下可退出的胶囊：计划 chip 出现，再选目标是两枚都在。 */
  await app.waitUntil(() => app.layout('id:composer-mode-chip-plan') !== null, { timeout: 5000 })
  await app.press('id:composer-plus')
  await app.waitUntil(() => app.layout('id:composer-palette') !== null, { timeout: 5000 })
  await app.press('id:palette-row-goal')
  await app.waitUntil(() => app.texts().some((text) => text.includes('goal=on')), { timeout: 5000 })
  await app.waitUntil(() => app.layout('id:composer-mode-chip-goal') !== null, { timeout: 5000 })
  await app.press('id:composer-mode-chip-plan')
  await app.waitUntil(() => app.layout('id:composer-mode-chip-plan') === null, { timeout: 5000 })

  /* 技能从加号面板选上后是正文里的内联记号（Zap + 标签），不再是卡上另起一排 chip。 */
  await app.press('id:composer-plus')
  await app.waitUntil(() => app.layout('id:composer-palette') !== null, { timeout: 5000 })
  await app.press('id:palette-row-skill-code-review')
  await app.waitUntil(() => app.layout('id:composer-skill-chip-code-review') !== null, { timeout: 5000 })
  expect(app.layout('id:composer-skill-chips')).toBeNull()
  const skillChip = app.layout('id:composer-skill-chip-code-review')
  expect(Math.abs((skillChip?.height ?? 0) - 22.75)).toBeLessThan(0.5)
  expect(skillChip?.width ?? 0).toBeLessThan(240)
  expect(skillChip?.width ?? 0).toBeGreaterThan(40)
  expect(app.texts()).toContain('code-review')
  /* 重复选同一枚不再插第二枚。 */
  await app.press('id:composer-plus')
  await app.waitUntil(() => app.layout('id:composer-palette') !== null, { timeout: 5000 })
  await app.press('id:palette-row-skill-code-review')
  await app.wait(200)
  expect(app.count('id:composer-skill-chip-code-review')).toBe(1)
  /* 打一句、提交：skills 走 onSubmit 的第二参（→ turns.submit 的 skills 字段），chip 随发送清掉。 */
  await app.type('id:composer-editor', 'review this')
  await app.screenshot('.artifacts/pixel/nsh-composer-chips.png')
  await app.press('id:composer-submit')
  await app.waitUntil(() => app.texts().some((text) => text.includes('send=review this|skills=code-review')), {
    timeout: 5000,
  })
  expect(app.layout('id:composer-skill-chip-code-review')).toBeNull()
  /* MCP 行插的是带字形与标签的记号，提交正文仍保留 @mcp:<id>。 */
  await app.press('id:composer-plus')
  await app.waitUntil(() => app.layout('id:composer-palette') !== null, { timeout: 5000 })
  await app.press('id:palette-row-mcp-github')
  await app.waitUntil(() => app.layout('id:composer-mcp-chip-github') !== null, { timeout: 5000 })
  await app.type('id:composer-editor', 'use tools')
  await app.press('id:composer-submit')
  await app.waitUntil(() => app.texts().some((text) => text.includes('send=@mcp:github use tools|skills=')), {
    timeout: 5000,
  })
  expect(app.layout('id:composer-mcp-chip-github')).toBeNull()
}, 120_000)

test('composer dark screenshot', async () => {
  const app = await open('./src/spikes/composer-app.tsx')
  await app.setViewport(820, 800)
  await app.setColorScheme('dark')
  await app.wait(300)
  await app.screenshot('.artifacts/pixel/nsh-composer-dark.png')
  await app.press('id:composer-posture')
  await app.waitUntil(() => app.texts().some((text) => text.includes('可不受限制地访问互联网')), { timeout: 5000 })
  await app.screenshot('.artifacts/pixel/nsh-composer-posture-dark.png')
}, 60_000)
