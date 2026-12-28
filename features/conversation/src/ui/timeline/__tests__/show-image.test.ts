import { describe, expect, test } from 'bun:test'
import type { ToolRow } from '../model'
import { showImageRefOf } from '../show-image'

function toolRow(overrides: Partial<ToolRow> = {}): ToolRow {
  return {
    kind: 'tool',
    key: 'tool-1',
    turn: 1,
    toolCallId: 'call-1',
    name: 'show_image',
    state: 'done',
    input: { path: 'out/chart.png' },
    ...overrides,
  }
}

describe('show_image 结构化结果解析', () => {
  test('读取附件 id、名称、MIME、尺寸与说明', () => {
    const row = toolRow({
      output: {
        content: [{ type: 'text', text: 'Image "chart.png" is now shown...' }],
        details: {
          kind: 'image',
          attachmentId: 'att-1',
          sha256: 'a'.repeat(64),
          name: 'chart.png',
          mime: 'image/png',
          size: 1200,
          width: 640,
          height: 360,
          caption: '  销量趋势  ',
        },
      },
    })
    expect(showImageRefOf(row)).toEqual({
      attachmentId: 'att-1',
      name: 'chart.png',
      mime: 'image/png',
      width: 640,
      height: 360,
      caption: '销量趋势',
    })
  })

  test('运行中、失败或缺少必要字段的行不产生图片块', () => {
    const details = { kind: 'image', attachmentId: 'att-1', name: 'chart.png', mime: 'image/png' }
    expect(showImageRefOf(toolRow({ state: 'running', output: { details } }))).toBeUndefined()
    expect(showImageRefOf(toolRow({ state: 'error', output: { details } }))).toBeUndefined()
    expect(showImageRefOf(toolRow({ output: { details: { kind: 'image' } } }))).toBeUndefined()
    expect(showImageRefOf(toolRow({ output: { details: { kind: 'image', attachmentId: 'att-1' } } }))).toBeUndefined()
    expect(showImageRefOf(toolRow({ output: 'text' }))).toBeUndefined()
  })

  test('忽略无效尺寸与空白说明，保留可选字段缺省', () => {
    const row = toolRow({
      output: {
        details: {
          kind: 'image',
          attachmentId: 'att-2',
          name: 'final.PNG',
          mime: 'image/png',
          width: 0,
          height: -1,
          caption: '   ',
        },
      },
    })
    expect(showImageRefOf(row)).toEqual({
      attachmentId: 'att-2',
      name: 'final.PNG',
      mime: 'image/png',
    })
  })
})
