import { describe, expect, test } from 'bun:test'
import { COMMENT_LIMIT, decodePickerMessage, ELEMENT_TYPE_LIMIT, REPORT_LIMIT } from '../picker-message'

/*
 * NSH 拾取脚本 postMessage 载荷解码：只收完整的两类消息，截断上限与旧宿主一致。
 */

describe('拾取消息解码', () => {
  test('提交消息：字段落位、元素类型压成一行、过长内容按旧上限截断', () => {
    const outcome = decodePickerMessage(
      JSON.stringify({
        token: 'tok-1',
        kind: 'submitted',
        submission: 'attach',
        elementType: '  button\n.primary  ',
        comment: '改颜色',
        report: '# 所选元素\n正文',
      }),
    )
    expect(outcome).toEqual({
      kind: 'submitted',
      token: 'tok-1',
      submission: 'attach',
      elementType: 'button .primary',
      comment: '改颜色',
      report: '# 所选元素\n正文',
    })

    const long = decodePickerMessage(
      JSON.stringify({
        token: 'tok-2',
        kind: 'submitted',
        submission: 'send',
        elementType: 'x'.repeat(ELEMENT_TYPE_LIMIT + 20),
        comment: 'c'.repeat(COMMENT_LIMIT + 10),
        report: 'r'.repeat(REPORT_LIMIT + 10),
      }),
    )
    expect(long?.kind).toBe('submitted')
    if (long?.kind === 'submitted') {
      expect(long.elementType).toHaveLength(ELEMENT_TYPE_LIMIT)
      expect(long.comment).toHaveLength(COMMENT_LIMIT)
      expect(long.report).toHaveLength(REPORT_LIMIT)
    }
  })

  test('取消消息只带 token', () => {
    expect(decodePickerMessage(JSON.stringify({ token: 'tok-1', kind: 'cancelled' }))).toEqual({
      kind: 'cancelled',
      token: 'tok-1',
    })
  })

  test('残缺、未知或认不出的载荷一律丢弃', () => {
    expect(decodePickerMessage('not json')).toBeNull()
    expect(decodePickerMessage('[]')).toBeNull()
    expect(decodePickerMessage(JSON.stringify({ token: '', kind: 'cancelled' }))).toBeNull()
    expect(decodePickerMessage(JSON.stringify({ token: 't', kind: 'other' }))).toBeNull()
    expect(
      decodePickerMessage(
        JSON.stringify({ token: 't', kind: 'submitted', submission: 'x', elementType: 'a', report: 'b' }),
      ),
    ).toBeNull()
    expect(
      decodePickerMessage(
        JSON.stringify({ token: 't', kind: 'submitted', submission: 'send', elementType: ' ', report: 'b' }),
      ),
    ).toBeNull()
    expect(
      decodePickerMessage(
        JSON.stringify({ token: 't', kind: 'submitted', submission: 'send', elementType: 'a', report: '' }),
      ),
    ).toBeNull()
  })
})
