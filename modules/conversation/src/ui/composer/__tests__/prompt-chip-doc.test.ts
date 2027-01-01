import { describe, expect, test } from 'bun:test'
import { type PromptDocJSON, promptDocOf } from '../prompt-chip-model'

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

  test('多行正文每行一段，技能只挂在首段', () => {
    const doc = promptDocOf('第一行\n\n第二行', ['review'])
    const paragraphs = doc.content ?? []
    expect(paragraphs).toHaveLength(3)
    expect(paragraphs[0]?.content?.map((node: PromptDocJSON) => node.type)).toEqual(['promptChip', 'text', 'text'])
    expect(paragraphs[1]).toEqual({ type: 'paragraph' })
    expect(paragraphs[2]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: '第二行' }] })
  })
})
