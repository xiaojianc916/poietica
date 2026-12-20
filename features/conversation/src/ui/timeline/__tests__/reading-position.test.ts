import { describe, expect, test } from 'bun:test'
import { readingKeyOf, readingOf, readingPlanOf, rememberReading } from '../reading-position'

describe('readingPlanOf', () => {
  test('没有记录或停在末尾时回到末尾', () => {
    expect(readingPlanOf(null, [{ key: 'a' }])).toEqual({ atEnd: true, index: 0, offset: 0 })
    expect(readingPlanOf({ atEnd: true, position: { index: 4, offset: 12 }, anchor: 'e' }, [{ key: 'a' }])).toEqual({
      atEnd: true,
      index: 0,
      offset: 0,
    })
  })

  test('按锚点行恢复阅读位置', () => {
    const plan = readingPlanOf({ atEnd: false, position: { index: 1, offset: 36 }, anchor: 'c' }, [
      { key: 'a' },
      { key: 'b' },
      { key: 'c' },
    ])
    expect(plan).toEqual({ atEnd: false, index: 2, offset: 36 })
  })

  test('锚点行缺失且原索引仍有效时保持索引与偏移', () => {
    const plan = readingPlanOf({ atEnd: false, position: { index: 1, offset: 18 }, anchor: 'gone' }, [
      { key: 'a' },
      { key: 'b' },
    ])
    expect(plan).toEqual({ atEnd: false, index: 1, offset: 18 })
  })

  test('目标不在当前页时从顶部显示', () => {
    const plan = readingPlanOf({ atEnd: false, position: { index: 9, offset: 18 }, anchor: 'gone' }, [
      { key: 'a' },
      { key: 'b' },
    ])
    expect(plan).toEqual({ atEnd: false, index: 0, offset: 0 })
  })
})

describe('reading store', () => {
  test('按线程与代理分别记录', () => {
    const main = readingKeyOf('t1', 'main')
    const sub = readingKeyOf('t1', 'sub')
    rememberReading(main, { atEnd: false, position: { index: 2, offset: 10 }, anchor: 'row-2' })
    rememberReading(sub, { atEnd: true, position: null, anchor: null })
    expect(readingOf(main)?.position).toEqual({ index: 2, offset: 10 })
    expect(readingOf(sub)?.atEnd).toBe(true)
  })
})
