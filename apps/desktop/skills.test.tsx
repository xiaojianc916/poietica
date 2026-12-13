import { expect, open, test } from 'nsh/test'

/*
 * 技能页：三来源筛选、可写性（只有本机能停用/移除）、SKILL.md 预览。
 */

test('skills page', async () => {
  const app = await open('./src/spikes/skills-app.tsx')
  await app.setViewport(800, 900)
  await app.waitUntil(() => app.texts().some((text) => text.includes('代码审查')), { timeout: 10000 })

  const initial = app.texts().join(' | ')
  expect(initial).toContain('我的笔记')
  expect(initial).toContain('部署流程')
  expect(initial).toContain('全部 · 3')

  await app.press('id:skill-user-notes >> text:我的笔记')
  await app.waitUntil(() => app.layout('id:skill-document') !== null, { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('第一条')
  await app.press('text:关闭')

  await app.press('id:skill-enabled-user-notes')
  await app.waitUntil(() => app.texts().join(' | ').includes('user-notes=false'), { timeout: 5000 })

  await app.press('label:我的笔记 的更多操作')
  await app.waitUntil(() => app.texts().some((text) => text.includes('移到回收站')), { timeout: 5000 })
  await app.press('text:移到回收站')
  await app.waitUntil(() => app.texts().some((text) => text.includes('移除 我的笔记？')), { timeout: 5000 })
  await app.press('id:confirm-accept')
  await app.waitUntil(() => app.texts().join(' | ').includes('user-notes'), { timeout: 5000 })
  expect(app.texts().join(' | ')).not.toContain('我的笔记')
}, 60_000)
