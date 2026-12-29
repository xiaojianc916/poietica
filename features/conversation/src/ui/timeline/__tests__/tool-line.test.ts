import { describe, expect, test } from 'bun:test'
import { readFilePathOf, toolLine } from '../tool-line'

const WINDOWS_PATH = 'D:\\work\\poietica\\src\\status-capsule.tsx'
const SLASH_PATH = 'D:/work/poietica/src/status-capsule.tsx'

describe('读取工具的文件名提取', () => {
  test('整文件读取只保留文件名', () => {
    expect(readFilePathOf({ path: WINDOWS_PATH })).toBe(WINDOWS_PATH)
    expect(toolLine('read', { path: WINDOWS_PATH })).toBe('读取 status-capsule.tsx')
  })

  test('路径内联的选择器从文件名中剥离', () => {
    expect(readFilePathOf({ path: `${SLASH_PATH}:45-77` })).toBe(SLASH_PATH)
    expect(toolLine('read', { path: `${SLASH_PATH}:45-77` })).toBe('读取 status-capsule.tsx')
  })

  test('区间列表、开放区间、尾段与 raw 后缀都被剥离', () => {
    expect(readFilePathOf({ path: `${SLASH_PATH}:1-30,45-77` })).toBe(SLASH_PATH)
    expect(readFilePathOf({ path: `${SLASH_PATH}:45-` })).toBe(SLASH_PATH)
    expect(readFilePathOf({ path: `${SLASH_PATH}:-20` })).toBe(SLASH_PATH)
    expect(readFilePathOf({ path: `${SLASH_PATH}:45-77:raw` })).toBe(SLASH_PATH)
    expect(readFilePathOf({ path: `${SLASH_PATH}:raw` })).toBe(SLASH_PATH)
  })

  test('外部范围参数不影响文件名', () => {
    expect(readFilePathOf({ path: SLASH_PATH, offset: 45, limit: 33 })).toBe(SLASH_PATH)
    expect(toolLine('read', { path: SLASH_PATH, offset: 45, limit: 33 })).toBe('读取 status-capsule.tsx')
  })

  test('URL 读取保持原样文本', () => {
    expect(readFilePathOf({ path: 'https://example.com/a.ts:45-77' })).toBeUndefined()
    expect(toolLine('read', { path: 'https://example.com/a.ts:45-77' })).toBe(
      '读取 https://example.com/a.ts:45-77',
    )
  })

  test('其他工具的行文本不变', () => {
    expect(toolLine('bash', { command: 'bun test' })).toBe('运行 bun test')
  })
})
