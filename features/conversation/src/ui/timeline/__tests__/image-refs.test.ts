import { describe, expect, test } from 'bun:test'
import { imageRefsOf, rewriteInlineImageRefs } from '../image-refs'
import type { AssistantRow, Row, ToolRow, UserRow } from '../model'

const SENT_URL = 'file:///C:/Users/a/AppData/Roaming/Poietica/attachments/5b/5b85'

function userRow(images: UserRow['images'], key = 'u1'): UserRow {
  return { kind: 'user', key, turn: 1, text: '', skills: [], files: [], images }
}

function showImageRow(output: unknown, key = 't1', state: ToolRow['state'] = 'done'): ToolRow {
  return {
    kind: 'tool',
    key,
    turn: 1,
    toolCallId: 'call-1',
    name: 'show_image',
    state,
    output,
  }
}

function assistantRow(text: string): AssistantRow {
  return { kind: 'assistant', key: 'a1', turn: 1, text, streaming: false }
}

describe('omp 线引用图片渲染', () => {
  test('模型未复制 markdown、改用 $$IMG1$$ 引用时，解析到本轮 show_image 的附件', () => {
    const rows: Row[] = [
      userRow([]),
      showImageRow({ content: [{ type: 'text', text: `![测试图片](${SENT_URL})` }] }),
      assistantRow('$$IMG1$$\n\n图片见上。'),
    ]
    const refs = imageRefsOf(rows)
    expect(rewriteInlineImageRefs('$$IMG1$$\n\n图片见上。', refs)).toBe(`![测试图片](${SENT_URL})\n\n图片见上。`)
  })

  test('show_image 文本结果为字符串时同样提取附件地址', () => {
    const refs = imageRefsOf([showImageRow(`![图标](${SENT_URL})`)])
    expect(rewriteInlineImageRefs('$$IMG1$$', refs)).toBe(`![图标](${SENT_URL})`)
  })

  test('用户图片优先占用 $$IMG<n>$$ 编号，超出的编号对应 show_image 发出的图片', () => {
    const rows: Row[] = [
      userRow([{ name: 'one.png', previewData: 'blob:one' }, { name: 'no-preview.png' }], 'u1'),
      showImageRow({ content: [{ type: 'text', text: `![图表](${SENT_URL})` }] }),
    ]
    const refs = imageRefsOf(rows)
    expect(rewriteInlineImageRefs('$$IMG1$$ $$IMG2$$ $$IMG3$$ $$IMG4$$', refs)).toBe(
      `![one.png](blob:one) $$IMG2$$ ![图表](${SENT_URL}) $$IMG4$$`,
    )
  })

  test('失败的 show_image 与其它工具不占图片编号', () => {
    const rows: Row[] = [
      showImageRow(`![坏的](${SENT_URL})`, 'e1', 'error'),
      {
        kind: 'tool',
        key: 't2',
        turn: 1,
        toolCallId: 'call-2',
        name: 'read',
        state: 'done',
        output: { content: [{ type: 'text', text: `![不该出现](${SENT_URL})` }] },
      },
      showImageRow({ content: [{ type: 'text', text: `![好的](${SENT_URL})` }] }, 't3'),
    ]
    const refs = imageRefsOf(rows)
    expect(rewriteInlineImageRefs('$$IMG1$$', refs)).toBe(`![好的](${SENT_URL})`)
  })

  test('不含图片引用的 Markdown 原样返回', () => {
    const refs = imageRefsOf([])
    expect(rewriteInlineImageRefs('# 标题\n\n$$x^2$$', refs)).toBe('# 标题\n\n$$x^2$$')
  })
})
