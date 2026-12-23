import { describe, expect, test } from 'bun:test'
import { hasAnsi, parseAnsi } from '../ansi-text'

describe('parseAnsi', () => {
  test('纯文本按行拆分且无颜色', () => {
    const lines = parseAnsi('first\nsecond')
    expect(lines).toHaveLength(2)
    expect(lines[0]!.runs).toEqual([
      { text: 'first', color: null, bold: false, dim: false, italic: false, underline: false },
    ])
    expect(lines[1]!.runs[0]!.text).toBe('second')
  })

  test('SGR 颜色、加粗与重置', () => {
    const lines = parseAnsi('\u001b[31merr\u001b[1m!\u001b[0m ok')
    const runs = lines[0]!.runs
    expect(runs).toHaveLength(3)
    expect(runs[0]).toMatchObject({ text: 'err', color: { kind: 'basic', index: 1 }, bold: false })
    expect(runs[1]).toMatchObject({ text: '!', color: { kind: 'basic', index: 1 }, bold: true })
    expect(runs[2]).toMatchObject({ text: ' ok', color: null, bold: false })
  })

  test('亮色、256 色与真彩色', () => {
    const lines = parseAnsi('\u001b[92mg\u001b[38;5;196mr\u001b[38;2;1;2;3mb\u001b[39mn')
    const runs = lines[0]!.runs
    expect(runs[0]).toMatchObject({ text: 'g', color: { kind: 'basic', index: 10 } })
    expect(runs[1]).toMatchObject({ text: 'r', color: { kind: 'rgb', css: 'rgb(255, 0, 0)' } })
    expect(runs[2]).toMatchObject({ text: 'b', color: { kind: 'rgb', css: 'rgb(1, 2, 3)' } })
    expect(runs[3]).toMatchObject({ text: 'n', color: null })
  })

  test('非 SGR 控制序列与 OSC 被移除，CRLF 归一', () => {
    const lines = parseAnsi('\u001b[2K\u001b]0;title\u0007ok\r\nnext')
    expect(lines).toHaveLength(2)
    expect(lines[0]!.runs[0]!.text).toBe('ok')
    expect(lines[1]!.runs[0]!.text).toBe('next')
    expect(hasAnsi('\u001b[31mred')).toBe(true)
    expect(hasAnsi('plain')).toBe(false)
  })
})
