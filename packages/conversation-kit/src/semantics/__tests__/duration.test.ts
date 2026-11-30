import { describe, expect, test } from 'bun:test'
import { formatRunDuration } from '../duration'

/*
 * 运行状态行与封条的用时口径（DSH formatRunDuration）：
 * 整秒向下取整、六十秒起才带分、一小时起才带小时，秒永远在场。
 *
 * 拆成 parts 是为了让**只有数字**换等宽字（DSH 的 durationNumber）；下面钉的是口径本身，
 * 分格形状单独一组。
 */

const textOf = (span: number): string =>
  formatRunDuration(span)
    .map((part) => part.text)
    .join('')

describe('运行用时', () => {
  test('整秒向下取整；六十秒起才带分、一小时起才带小时，秒永远在场', () => {
    expect(textOf(1_999)).toBe('1秒')
    expect(textOf(2_000)).toBe('2秒')
    expect(textOf(4_000)).toBe('4秒')
    expect(textOf(59_999)).toBe('59秒')
    expect(textOf(60_000)).toBe('1分0秒')
    expect(textOf(90_000)).toBe('1分30秒')
    expect(textOf(3_599_000)).toBe('59分59秒')
    expect(textOf(3_600_000)).toBe('1小时0分0秒')
    expect(textOf(3_661_000)).toBe('1小时1分1秒')
  })

  test('负数与非法值当 0：宁可少报，也不要一个负的时长上屏', () => {
    expect(textOf(-1)).toBe('0秒')
    expect(textOf(Number.NaN)).toBe('0秒')
  })
})

describe('数字与单位分格（等宽字只戴在数字上）', () => {
  test('数字与单位交替，汉字不戴等宽', () => {
    expect(formatRunDuration(4_000)).toEqual([
      { numeric: true, text: '4' },
      { numeric: false, text: '秒' },
    ])
    expect(formatRunDuration(86_000)).toEqual([
      { numeric: true, text: '1' },
      { numeric: false, text: '分' },
      { numeric: true, text: '26' },
      { numeric: false, text: '秒' },
    ])
    expect(formatRunDuration(3_661_000).map((part) => part.text)).toEqual(['1', '小时', '1', '分', '1', '秒'])
  })
})
