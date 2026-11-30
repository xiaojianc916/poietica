import { describe, expect, test } from 'bun:test'
import { createId } from '../id'

describe('createId', () => {
  test('长度 26', () => {
    expect(createId().length).toBe(26)
  })

  test('同一 now 连续生成 1000 个严格递增', () => {
    const ids = Array.from({ length: 1000 }, () => createId(1_700_000_000_000))
    for (let i = 1; i < ids.length; i++) expect(ids[i]! > ids[i - 1]!).toBe(true)
  })

  test('时钟回拨后仍大于前一个', () => {
    const a = createId(5)
    const b = createId(3)
    expect(b > a).toBe(true)
  })

  test('非法时间戳抛 RangeError', () => {
    expect(() => createId(-1)).toThrow(RangeError)
  })
})
