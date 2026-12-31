import { describe, expect, test } from 'bun:test'
import { computeFile, patchOf } from '../diff/unified-diff'

describe('computeFile', () => {
  test('只带 3 行上下文时，前面那些行是一条展不开的折叠带', () => {
    const before = Array.from({ length: 20 }, (_, index) => String(index + 1)).join('\n')
    const after = before.replace('\n10\n', '\nten\n')
    const file = computeFile('many.txt', before, after)
    const gap = file.rows[0]

    expect(file.stat).toEqual({ added: 1, removed: 1 })
    expect(gap?.kind).toBe('gap')
    expect(gap?.lines).toBe(6)
    expect(gap?.hidden).toHaveLength(0)
  })
})

describe('patchOf', () => {
  test('补丁只含改动与上下各三行，行号按原文件', () => {
    const before = Array.from({ length: 20 }, (_, index) => String(index + 1)).join('\n')
    const after = before.replace('\n10\n', '\nten\n')
    const text = patchOf('many.txt', before, after)

    expect(text).toContain('@@ -7,7 +7,7 @@\n 7\n 8\n 9\n-10\n+ten\n 11\n 12\n 13\n')
    expect(text).not.toContain('\n 1\n')
  })
})
