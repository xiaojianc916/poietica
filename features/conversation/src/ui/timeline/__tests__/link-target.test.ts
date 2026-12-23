import { describe, expect, test } from 'bun:test'
import { linkTargetOf } from '../link-target'

describe('linkTargetOf', () => {
  test('外链与 mailto', () => {
    expect(linkTargetOf('https://example.com/a?b=1', null)).toEqual({
      kind: 'external',
      url: 'https://example.com/a?b=1',
    })
    expect(linkTargetOf('mailto:a@b.com', null)).toEqual({ kind: 'external', url: 'mailto:a@b.com' })
  })

  test('标题锚点', () => {
    expect(linkTargetOf('#section', 'D:/repo')).toEqual({ kind: 'anchor' })
  })

  test('相对路径与行号后缀', () => {
    expect(linkTargetOf('src/app.ts', 'D:/repo')).toEqual({ kind: 'file', path: 'src/app.ts' })
    expect(linkTargetOf('./src/app.ts:12:4', 'D:/repo')).toEqual({ kind: 'file', path: 'src/app.ts' })
  })

  test('工作区内绝对路径转为相对路径', () => {
    expect(linkTargetOf('D:\\repo\\src\\app.ts', 'D:/repo')).toEqual({ kind: 'file', path: 'src/app.ts' })
    expect(linkTargetOf('file:///D:/repo/src/app.ts', 'D:/repo')).toEqual({ kind: 'file', path: 'src/app.ts' })
  })

  test('工作区外路径与未知协议忽略', () => {
    expect(linkTargetOf('D:/other/secret.ts', 'D:/repo')).toEqual({ kind: 'ignore' })
    expect(linkTargetOf('vscode://file/x', 'D:/repo')).toEqual({ kind: 'ignore' })
    expect(linkTargetOf('//example.com/x', 'D:/repo')).toEqual({ kind: 'ignore' })
    expect(linkTargetOf('', 'D:/repo')).toEqual({ kind: 'ignore' })
  })
})
