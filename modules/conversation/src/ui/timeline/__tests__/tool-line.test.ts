import { describe, expect, test } from 'bun:test'
import { readFilePathOf, toolLine } from '../tool-line'

const WINDOWS_PATH = 'D:\\work\\poietica\\src\\status-capsule.tsx'
const SLASH_PATH = 'D:/work/poietica/src/status-capsule.tsx'

describe('读取工具的文件路径提取', () => {
  test('整文件读取返回原路径', () => {
    expect(readFilePathOf({ path: WINDOWS_PATH })).toBe(WINDOWS_PATH)
  })

  test('路径内联的选择器从文件名中剥离', () => {
    expect(readFilePathOf({ path: `${SLASH_PATH}:45-77` })).toBe(SLASH_PATH)
  })

  test('区间列表、开放区间、尾段与 raw 后缀都被剥离', () => {
    expect(readFilePathOf({ path: `${SLASH_PATH}:1-30,45-77` })).toBe(SLASH_PATH)
    expect(readFilePathOf({ path: `${SLASH_PATH}:45-` })).toBe(SLASH_PATH)
    expect(readFilePathOf({ path: `${SLASH_PATH}:-20` })).toBe(SLASH_PATH)
    expect(readFilePathOf({ path: `${SLASH_PATH}:45-77:raw` })).toBe(SLASH_PATH)
    expect(readFilePathOf({ path: `${SLASH_PATH}:raw` })).toBe(SLASH_PATH)
  })

  test('外部范围参数不影响路径', () => {
    expect(readFilePathOf({ path: SLASH_PATH, offset: 45, limit: 33 })).toBe(SLASH_PATH)
  })

  test('URL 路径不作为文件路径', () => {
    expect(readFilePathOf({ path: 'https://example.com/a.ts:45-77' })).toBeUndefined()
  })
})

describe('工具行文本', () => {
  test('有意图时用意图，尾部句点去掉', () => {
    expect(toolLine('bash', { command: 'bun test' }, 'Running the suite.')).toBe('Running the suite')
  })

  test('没有意图时用参数里第一个可读字符串的首行', () => {
    expect(toolLine('bash', { command: 'bun test --watch', timeout: 30 })).toBe('运行 bun test --watch')
    expect(toolLine('eval', { code: '\n  const tabs = await browser.tabs?.();\nprint(tabs);', language: 'js' })).toBe(
      '运行代码 const tabs = await browser.tabs?.();',
    )
    expect(toolLine('write', { path: 'src/a.ts', content: 'x' })).toBe('写入 src/a.ts')
  })

  test('没有可用参数时只剩动词，未知工具用原名', () => {
    expect(toolLine('eval', {})).toBe('运行代码')
    expect(toolLine('ask', { html: '<div>问题</div>' })).toBe('提问')
    expect(toolLine('browser_eval', {})).toBe('browser_eval')
  })
})
