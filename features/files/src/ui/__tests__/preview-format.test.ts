import { describe, expect, test } from 'bun:test'
import { parseDelimited, previewKindOf, resolveDocumentLink } from '../preview-format'

describe('previewKindOf', () => {
  test('按扩展名识别预览类型', () => {
    expect(previewKindOf('README.md')).toBe('markdown')
    expect(previewKindOf('docs/spec.mdx')).toBe('markdown')
    expect(previewKindOf('data/rows.csv')).toBe('csv')
    expect(previewKindOf('data/rows.TSV')).toBe('tsv')
    expect(previewKindOf('public/index.html')).toBe('html')
    expect(previewKindOf('src/app.ts')).toBe('text')
  })
})

describe('parseDelimited', () => {
  test('解析引号、转义与换行', () => {
    const table = parseDelimited('name,note\n"a,b","line1\nline2"\n"he said ""hi""",plain\r\n', ',')
    expect(table.header).toEqual(['name', 'note'])
    expect(table.rows).toEqual([
      ['a,b', 'line1\nline2'],
      ['he said "hi"', 'plain'],
    ])
    expect(table.truncated).toBe(false)
  })

  test('空行与末尾分隔符', () => {
    const table = parseDelimited('a\tb\n1\t\n2\t3\n', '\t')
    expect(table.header).toEqual(['a', 'b'])
    expect(table.rows).toEqual([
      ['1', ''],
      ['2', '3'],
    ])
  })

  test('超出上限时标记截断', () => {
    const lines = Array.from({ length: 520 }, (_, index) => `r${String(index)}`).join('\n')
    const table = parseDelimited(lines, ',')
    expect(table.header).toEqual(['r0'])
    expect(table.rows).toHaveLength(499)
    expect(table.truncated).toBe(true)
  })
})

describe('resolveDocumentLink', () => {
  test('外链、相对路径与目录回退', () => {
    expect(resolveDocumentLink('https://example.com', 'docs/a.md')).toEqual({
      kind: 'external',
      url: 'https://example.com',
    })
    expect(resolveDocumentLink('./b.md:12', 'docs/a.md')).toEqual({ kind: 'file', path: 'docs/b.md' })
    expect(resolveDocumentLink('../src/app.ts', 'docs/a.md')).toEqual({ kind: 'file', path: 'src/app.ts' })
    expect(resolveDocumentLink('#heading', 'docs/a.md')).toEqual({ kind: 'ignore' })
  })
})
