import { describe, expect, test } from 'bun:test'
import { documentPath, pathCrumbs, skillDocumentFacts, skillDocumentOf } from '../skill-document'

/*
 * 技能文档的 frontmatter 读取与路径换算（照 legacy skill-document / skill-document-pane）：
 * 事实表四栏、缺 frontmatter 的告警、目录路径补 SKILL.md、面包屑按分隔符切段。
 */

describe('SKILL.md 事实表', () => {
  test('读出名称、说明、类型、适用场景与调用方式，正文去掉 frontmatter', () => {
    const facts = skillDocumentFacts(
      '---\nname: 我的笔记\ndescription: 记录零碎想法\ntype: prompt\nwhenToUse: 随时记一笔\n---\n\n# 标题\n\n正文',
    )
    expect(facts).toEqual({
      name: '我的笔记',
      description: '记录零碎想法',
      body: '# 标题\n\n正文',
      type: 'prompt',
      whenToUse: '随时记一笔',
      disableModelInvocation: false,
      issues: [],
    })
  })

  test('缺 frontmatter / 缺结束线 / 未知类型都如实报问题', () => {
    expect(skillDocumentFacts('# 只有正文\n第二行').issues).toEqual(['SKILL.md 缺少 YAML frontmatter。'])
    expect(skillDocumentFacts('---\nname: x\ndescription: y').issues).toEqual([
      'SKILL.md 缺少 frontmatter 结束分隔符。',
    ])
    const facts = skillDocumentFacts('---\nname: x\ndescription: y\ntype: weird\n---\n正文')
    expect(facts.issues).toContain('当前 agent 不支持 type: weird。')
  })

  test('disableModelInvocation 的三种写法都算关闭模型自动调用', () => {
    for (const key of ['disableModelInvocation', 'disable-model-invocation', 'disable_model_invocation']) {
      const facts = skillDocumentFacts(`---\nname: x\ndescription: y\n${key}: true\n---\n`)
      expect(facts.disableModelInvocation).toBe(true)
    }
  })

  test('文档名优先取 frontmatter 的 name，缺失时回落到名册名字', () => {
    expect(skillDocumentOf({ name: '名册名', path: '/a' }, '# x').name).toBe('名册名')
    expect(skillDocumentOf({ name: '名册名', path: '/a' }, '---\nname: 文档名\ndescription: d\n---\n').name).toBe(
      '文档名',
    )
  })
})

describe('技能文档路径', () => {
  test('目录补 SKILL.md，已是 md 原样保留；反斜杠与正斜杠各按原样拼', () => {
    expect(documentPath(String.raw`C:\skills\notes`)).toBe(String.raw`C:\skills\notes\SKILL.md`)
    expect(documentPath('/skills/notes/')).toBe('/skills/notes/SKILL.md')
    expect(documentPath('/skills/notes/SKILL.md')).toBe('/skills/notes/SKILL.md')
  })

  test('面包屑按两种分隔符切段，前缀作键', () => {
    expect(pathCrumbs(String.raw`C:\skills\notes\SKILL.md`)).toEqual([
      { key: 'C:', label: 'C:' },
      { key: 'C:/skills', label: 'skills' },
      { key: 'C:/skills/notes', label: 'notes' },
      { key: 'C:/skills/notes/SKILL.md', label: 'SKILL.md' },
    ])
  })
})
