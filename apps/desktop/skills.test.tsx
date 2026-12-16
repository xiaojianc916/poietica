import { expect, open, test } from 'nsh/test'

async function launch() {
  const app = await open('./src/spikes/skills-app.tsx')
  await app.setViewport(1400, 900)
  await app.waitUntil(() => app.layout('id:settings-skills') !== null, { timeout: 10000 })
  return app
}

test('skill install uses the native pickers directly', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')
  expect(app.layout('id:skills-install-path')).toBeNull()

  await app.press('label:安装技能')
  await app.waitUntil(() => app.layout('id:skills-install-directory') !== null, { timeout: 5000 })
  await app.press('id:skills-install-directory')
  await app.waitUntil(() => text().includes('directory=C:/incoming/skill-folder'), { timeout: 5000 })
  expect(app.layout('id:skills-install-path')).toBeNull()

  /* 取消选择不装：夹具把下一次选择器结果切成 null。 */
  await app.press('id:skills-cancel-next')
  await app.press('label:安装技能')
  await app.waitUntil(() => app.layout('id:skills-install-directory') !== null, { timeout: 5000 })
  await app.press('id:skills-install-zip')
  await app.wait(200)
  expect(text()).not.toContain('zip=')

  await app.press('id:skills-cancel-next')
  await app.press('label:安装技能')
  await app.waitUntil(() => app.layout('id:skills-install-zip') !== null, { timeout: 5000 })
  await app.press('id:skills-install-zip')
  await app.waitUntil(() => text().includes('zip=C:/incoming/skill-pack.zip'), { timeout: 5000 })
}, 60_000)

/*
 * 技能页：三来源筛选、可写性（只有本机能停用/移除）、SKILL.md 右坞面板、
 * 搜索框键盘走位与 Enter 打开、行点击开关。
 */

test('skills page', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')

  const initial = text()
  expect(initial).toContain('我的笔记')
  expect(initial).toContain('部署流程')
  expect(initial).toContain('全部 · 3')

  /* 点行打开右坞技能文档：设置页裸面板（无标签条），预览是 frontmatter 事实表 + 正文。 */
  await app.press('id:skill-user-notes >> text:我的笔记')
  await app.waitUntil(() => app.layout('id:skill-document') !== null, { timeout: 5000 })
  expect(app.layout('id:dock-tab-strip')).toBeNull()
  expect((app.layout('id:dock-column')?.width ?? 0) > 0).toBe(true)
  const preview = text()
  expect(preview).toContain('记录零碎想法')
  expect(preview).toContain('可手动调用，也可由模型调用')
  expect(preview).toContain('随时记一笔')
  expect(preview).toContain('/skill:我的笔记')
  expect(preview).toContain('第一条')
  expect(preview).toContain('SKILL.md')
  await app.screenshot('.artifacts/pixel/nsh-skills-doc-preview.png')

  /* Preview / Source 切到源码：行号列 + 等宽原文。 */
  await app.press('id:skill-document-mode-source')
  await app.waitUntil(() => app.layout('id:skill-document-source') !== null, { timeout: 5000 })
  expect(app.layout('id:skill-document-prose')).toBeNull()
  expect(app.layout('id:skill-document-gutter')).not.toBeNull()
  expect(text()).toContain('name: 我的笔记')
  await app.screenshot('.artifacts/pixel/nsh-skills-doc-source.png')

  /* 再点同一行：收起右坞（列宽归零）。 */
  await app.press('id:skill-user-notes >> text:我的笔记')
  await app.waitUntil(() => (app.layout('id:dock-column')?.width ?? 0) === 0, { timeout: 5000 })

  /* 键盘走位：聚焦搜索框，Up 从末尾开始，Enter 打开部署流程；再 Up 换到我的笔记。 */
  await app.type('id:skills-search', '')
  await app.keyboard.press('up')
  await app.keyboard.press('enter')
  await app.waitUntil(() => text().includes('发布步骤') && text().includes('仅手动调用'), { timeout: 5000 })
  await app.waitUntil(() => (app.layout('id:dock-column')?.width ?? 0) > 0, { timeout: 5000 })
  await app.keyboard.press('up')
  await app.keyboard.press('enter')
  await app.waitUntil(() => text().includes('记录零碎想法'), { timeout: 5000 })
  await app.keyboard.press('down')
  await app.keyboard.press('enter')
  await app.waitUntil(() => text().includes('发布步骤'), { timeout: 5000 })
  await app.screenshot('.artifacts/pixel/nsh-skills-dock.png')

  /* 缺 frontmatter 的旧技能：预览事实表下方出告警。 */
  await app.press('id:skill-builtin-review >> text:代码审查')
  await app.waitUntil(() => text().includes('SKILL.md 缺少 YAML frontmatter。'), { timeout: 5000 })

  await app.press('id:skill-enabled-user-notes')
  await app.waitUntil(() => text().includes('user-notes=false'), { timeout: 5000 })

  await app.hover('id:skill-user-notes')
  await app.press('label:我的笔记 的更多操作')
  await app.waitUntil(() => app.texts().some((entry) => entry.includes('移到回收站')), { timeout: 5000 })
  await app.press('text:移到回收站')
  await app.waitUntil(() => text().includes('移除 我的笔记？'), { timeout: 5000 })
  await app.press('id:confirm-accept')
  await app.waitUntil(() => text().includes('user-notes'), { timeout: 5000 })
  expect(text()).not.toContain('我的笔记')
}, 60_000)
