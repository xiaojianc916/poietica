import { describe, expect, test } from 'bun:test'
import { hasPromptChip, type PromptDocNode, readComposerDoc } from '../prompt-chip-model'

/*
 * 输入卡技能 / MCP 记号的草稿投影（照 DOM 版 readDraftProjection 的语义）：
 * 技能记号为空白、只进 skills；MCP 记号为 `@mcp:<id>`；多段以空行分隔、硬换行保留。
 */

function text(value: string): PromptDocNode {
  return { type: 'text', text: value }
}

function chip(kind: 'skill' | 'mcp', name: string): PromptDocNode {
  return { type: 'promptChip', attrs: { kind, id: name, name, text: kind === 'mcp' ? `@mcp:${name}` : '' } }
}

function para(...content: PromptDocNode[]): PromptDocNode {
  return { type: 'paragraph', content }
}

describe('输入卡草稿投影', () => {
  test('技能只进 skills、正文不留字；MCP 在正文保留 @mcp:<id>', () => {
    const doc: PromptDocNode = {
      type: 'doc',
      content: [para(chip('skill', 'code-review'), text(' review this '), chip('mcp', 'github'))],
    }
    expect(readComposerDoc(doc)).toEqual({
      text: ' review this @mcp:github',
      skills: ['code-review'],
      mcp: ['github'],
    })
  })

  test('只有技能记号时正文为空（不会凭空技能触发可发送）', () => {
    const doc: PromptDocNode = { type: 'doc', content: [para(chip('skill', 'code-review'), text(' '))] }
    expect(readComposerDoc(doc).text.trim()).toBe('')
    expect(readComposerDoc(doc).skills).toEqual(['code-review'])
  })

  test('多段之间空一行，硬换行保留为换行，重复记号去重', () => {
    const doc: PromptDocNode = {
      type: 'doc',
      content: [
        para(text('第一段'), { type: 'hardBreak' }, text('第二行')),
        para(text('下一段 '), chip('skill', 'code-review'), chip('skill', 'code-review'), chip('mcp', 'github')),
      ],
    }
    expect(readComposerDoc(doc)).toEqual({
      text: '第一段\n第二行\n\n下一段 @mcp:github',
      skills: ['code-review'],
      mcp: ['github'],
    })
  })

  test('去重判据按类型与 id：同一名字的技能和 MCP 互不冲突', () => {
    const doc: PromptDocNode = { type: 'doc', content: [para(chip('skill', 'shared'), chip('mcp', 'shared'))] }
    expect(hasPromptChip(doc, 'skill', 'shared')).toBe(true)
    expect(hasPromptChip(doc, 'mcp', 'shared')).toBe(true)
    expect(hasPromptChip(doc, 'skill', 'other')).toBe(false)
  })
})
