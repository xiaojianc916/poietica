import { describe, expect, test } from 'bun:test'
import { readToolLine, sayToolLine } from '../tool-intent'

type Call = Parameters<typeof sayToolLine>[0]

/* 模型给工具入参时可能偏离 schema（真实故障：todo 的 task 是数组）。折叠行必须退回普通文案，而不是把异常抛给错误边界。 */
function call(overrides: Record<string, unknown>): Call {
  return {
    kind: 'todo',
    locations: [],
    subject: '整理目录',
    title: 'todo',
    ...overrides,
  } as unknown as Call
}

describe('工具折叠行容忍畸形字段', () => {
  test('subject 不是字符串：当作没写主语，仍按类别给出动词', () => {
    expect(sayToolLine(call({ subject: ['a', 'b'] }))).toBe('更新任务清单')
    expect(readToolLine(call({ subject: 7 }))).toBe('更新任务清单')
  })

  test('headline 不是字符串：忽略它，回到普通那一行', () => {
    expect(sayToolLine(call({ subject: '整理目录', headline: { text: '不该上屏' } }))).toBe('更新任务清单 整理目录')
  })

  test('title 不是字符串：兜底文案，不让 React 去渲染一个对象', () => {
    expect(readToolLine(call({ kind: 'other', subject: '', title: { nope: true } }))).toBe('调用工具')
  })
})
