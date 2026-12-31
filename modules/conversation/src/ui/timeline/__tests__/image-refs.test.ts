import { describe, expect, test } from 'bun:test'
import { imageRefsOf, rewriteInlineImageRefs } from '../image-refs'
import type { Row, ToolRow, UserRow } from '../model'

function userRow(images: UserRow['images'], key = 'u1'): UserRow {
  return { kind: 'user', key, turn: 1, text: '', skills: [], files: [], images }
}

function toolRow(name: string, key = 't1'): ToolRow {
  return { kind: 'tool', key, turn: 1, toolCallId: 'call-1', name, state: 'done' }
}

describe('omp 图片线引用解析', () => {
  test('用户图片按会话顺序占用编号，缺少预览的图片保留编号空位', () => {
    const rows: Row[] = [
      userRow([
        { name: 'one.png', previewData: 'blob:one' },
        { name: 'two.png', previewData: 'blob:two' },
      ]),
      userRow([{ name: 'no-preview.png' }, { name: 'three.png', previewData: 'blob:three' }], 'u2'),
    ]
    const refs = imageRefsOf(rows)
    expect(rewriteInlineImageRefs('$$IMG1$$ $$IMG2$$ $$IMG3$$ $$IMG4$$', refs)).toBe(
      '![one.png](blob:one) ![two.png](blob:two) $$IMG3$$ ![three.png](blob:three)',
    )
  })

  test('show_image 结果不占用 $$IMG 编号，后续用户图片仍按 omp 编号解析', () => {
    const rows: Row[] = [
      userRow([{ name: 'first.png', previewData: 'blob:first' }]),
      toolRow('show_image'),
      userRow([{ name: 'second.png', previewData: 'blob:second' }], 'u2'),
    ]
    const refs = imageRefsOf(rows)
    expect(rewriteInlineImageRefs('$$IMG2$$', refs)).toBe('![second.png](blob:second)')
    expect(rewriteInlineImageRefs('$$IMG3$$', refs)).toBe('$$IMG3$$')
  })

  test('未知编号与非图片引用原样保留', () => {
    const refs = imageRefsOf([userRow([{ name: 'one.png', previewData: 'blob:one' }])])
    expect(rewriteInlineImageRefs('$$IMG2$$ $$x^2$$', refs)).toBe('$$IMG2$$ $$x^2$$')
    expect(rewriteInlineImageRefs('没有引用', refs)).toBe('没有引用')
  })
})
