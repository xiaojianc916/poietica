import { describe, expect, test } from 'bun:test'
import { relativeTime } from '../relative-time'

const NOW = 1_800_000_000_000

describe('relativeTime', () => {
  test('一分钟内显示秒数，零秒显示现在', () => {
    expect(relativeTime(NOW, NOW)).toBe('现在')
    expect(relativeTime(NOW - 1_000, NOW)).toBe('1秒前')
    expect(relativeTime(NOW - 59_000, NOW)).toBe('59秒前')
  })

  test('按分钟、小时、天、周、月、年分档', () => {
    expect(relativeTime(NOW - 60_000, NOW)).toBe('1分钟前')
    expect(relativeTime(NOW - 3_599_000, NOW)).toBe('59分钟前')
    expect(relativeTime(NOW - 3_600_000, NOW)).toBe('1小时前')
    expect(relativeTime(NOW - 86_399_000, NOW)).toBe('23小时前')
    expect(relativeTime(NOW - 86_400_000, NOW)).toBe('昨天')
    expect(relativeTime(NOW - 172_800_000, NOW)).toBe('前天')
    expect(relativeTime(NOW - 604_800_000, NOW)).toBe('上周')
    expect(relativeTime(NOW - 2_592_000_000, NOW)).toBe('上个月')
    expect(relativeTime(NOW - 31_536_000_000, NOW)).toBe('去年')
  })

  test('未来时间显示现在，非法时间返回空串', () => {
    expect(relativeTime(NOW + 60_000, NOW)).toBe('现在')
    expect(relativeTime(Number.NaN, NOW)).toBe('')
    expect(relativeTime(NOW, Number.NaN)).toBe('')
  })
})
