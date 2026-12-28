import { describe, expect, test } from 'bun:test'
import { parseNameStatus, parseNumstat, parsePorcelainV2, toChangeLists } from '../parse'

const rec = (...lines: string[]): string => `${lines.join('\0')}\0`

describe('toChangeLists', () => {
  test('MM 同时在两组；A. 只在已暂存；.D 只在未暂存；renamed 暂存项带 oldPath；! 被忽略', () => {
    const status = parsePorcelainV2(
      rec(
        '1 MM N... 100644 100644 100644 h1 h2 both.ts',
        '1 A. N... 100644 100644 100644 h1 h2 added.ts',
        '1 .D N... 100644 100644 100644 h1 h2 deleted.ts',
        '2 R. N... 100644 100644 100644 h1 h2 R100 new.ts',
        'old.ts',
        '! ignored.log',
      ),
    )
    const { staged, unstaged } = toChangeLists(status.entries)
    expect(staged.map((e) => [e.path, e.change, e.oldPath])).toEqual([
      ['both.ts', 'modified', null],
      ['added.ts', 'added', null],
      ['new.ts', 'renamed', 'old.ts'],
    ])
    expect(unstaged.map((e) => [e.path, e.change])).toEqual([
      ['both.ts', 'modified'],
      ['deleted.ts', 'deleted'],
    ])
  })

  test('unmerged → 未暂存 conflicted；untracked → 未暂存 untracked', () => {
    const status = parsePorcelainV2(rec('u UU N... 100644 100644 100644 100644 h1 h2 h3 c.ts', '? new.txt'))
    const { staged, unstaged } = toChangeLists(status.entries)
    expect(staged.length).toBe(0)
    expect(unstaged.map((e) => [e.path, e.change])).toEqual([
      ['c.ts', 'conflicted'],
      ['new.txt', 'untracked'],
    ])
  })
})

describe('parseNumstat', () => {
  test('普通、二进制、重命名三种记录', () => {
    const entries = parseNumstat('3\t4\tsrc/a.ts\0-\t-\tlogo.png\0')
    expect(entries).toEqual([
      { path: 'src/a.ts', oldPath: null, additions: 3, deletions: 4, binary: false },
      { path: 'logo.png', oldPath: null, additions: null, deletions: null, binary: true },
    ])
    const renamed = parseNumstat('1\t2\t\0old.ts\0new.ts\0')
    expect(renamed).toEqual([{ path: 'new.ts', oldPath: 'old.ts', additions: 1, deletions: 2, binary: false }])
  })
})

describe('parseNameStatus', () => {
  test('M 与 R087 两种记录', () => {
    expect(parseNameStatus('M\0src/a.ts\0')).toEqual([{ status: 'M', path: 'src/a.ts', oldPath: null, score: null }])
    expect(parseNameStatus('R087\0old.ts\0new.ts\0')).toEqual([
      { status: 'R', path: 'new.ts', oldPath: 'old.ts', score: 87 },
    ])
  })
})
