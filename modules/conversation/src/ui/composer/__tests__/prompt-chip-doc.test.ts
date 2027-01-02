import { describe, expect, test } from 'bun:test'
import { hasMcpMention, type PromptDocJSON, promptDocOf } from '../prompt-chip-model'

describe('用户消息的富文本文档', () => {
  test('技能 chip 与正文同一段落内联排列', () => {
    expect(promptDocOf('随便绘制一个图标看看', ['kubai-icons'])).toEqual({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'promptChip',
              attrs: { kind: 'skill', id: 'kubai-icons', name: 'kubai-icons', text: '' },
            },
            { type: 'text', text: ' ' },
            { type: 'text', text: '随便绘制一个图标看看' },
          ],
        },
      ],
    })
  })

  test('正文里的 MCP 提及渲染为 chip，标记不留在正文', () => {
    expect(promptDocOf('@mcp:nsh-preview 这个可以看见吗', [])).toEqual({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'promptChip',
              attrs: { kind: 'mcp', id: 'nsh-preview', name: 'nsh-preview', text: '@mcp:nsh-preview' },
            },
            { type: 'text', text: ' 这个可以看见吗' },
          ],
        },
      ],
    })
  })

  test('一行里的多个 MCP 提及各成 chip，其余文字保持原样', () => {
    const doc = promptDocOf('先看 @mcp:alpha 再看 @mcp:beta-2。', [])
    expect(doc.content?.[0]?.content).toEqual([
      { type: 'text', text: '先看 ' },
      { type: 'promptChip', attrs: { kind: 'mcp', id: 'alpha', name: 'alpha', text: '@mcp:alpha' } },
      { type: 'text', text: ' 再看 ' },
      { type: 'promptChip', attrs: { kind: 'mcp', id: 'beta-2', name: 'beta-2', text: '@mcp:beta-2' } },
      { type: 'text', text: '。' },
    ])
  })

  test('MCP 提及判定与完整标记一致', () => {
    expect(hasMcpMention('@mcp:nsh-preview 这个可以看见吗')).toBe(true)
    expect(hasMcpMention('再看一行 @mcp:alpha')).toBe(true)
    expect(hasMcpMention('这个可以看见吗')).toBe(false)
    expect(hasMcpMention('@mcp: 缺名称')).toBe(false)
  })

  test('多行正文每行一段，技能只挂在首段', () => {
    const doc = promptDocOf('第一行\n\n第二行', ['review'])
    const paragraphs = doc.content ?? []
    expect(paragraphs).toHaveLength(3)
    expect(paragraphs[0]?.content?.map((node: PromptDocJSON) => node.type)).toEqual(['promptChip', 'text', 'text'])
    expect(paragraphs[1]).toEqual({ type: 'paragraph' })
    expect(paragraphs[2]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: '第二行' }] })
  })
})
