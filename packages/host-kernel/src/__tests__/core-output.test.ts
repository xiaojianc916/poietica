import { describe, expect, test } from 'bun:test'
import { createTestLogger } from '@poietica/test-kit'
import { createCoreOutputSink } from '../core-output'

describe('Core 的意外输出 → Host 日志', () => {
  test('stderr 首条记 warn（只有字节数），后续只记 debug 元数据；正文不落盘', () => {
    const logger = createTestLogger()
    const sink = createCoreOutputSink(logger)
    sink.line('{"level":"info","msg":"looks like json"}')
    sink.line('   ')
    sink.stray('garbage on stdout')
    expect(logger.records.map((r) => [r.level, r.msg, r.data.scope])).toEqual([
      ['warn', 'core wrote unexpected stderr output', 'core-output'],
      ['debug', 'core unexpected output', 'core-output'],
      ['warn', 'core wrote stray stdout', 'core-output'],
      ['debug', 'core unexpected output', 'core-output'],
    ])
    expect(logger.records[0]?.data.event).toBe('core.output.detected')
    expect(logger.records[0]?.data.bytes).toBe(Buffer.byteLength('{"level":"info","msg":"looks like json"}'))
    expect(logger.records[0]?.data).not.toHaveProperty('line')
  })

  test('像崩溃栈的行以 error 记一条有界尾巴（截到 2000 字符）', () => {
    const logger = createTestLogger()
    const sink = createCoreOutputSink(logger)
    sink.line(`Error: ${'x'.repeat(10_000)}`)
    sink.line('    at foo (bar.ts:1:1)')
    expect(logger.records.filter((r) => r.level === 'error')).toHaveLength(1)
    expect(logger.records[0]?.data.event).toBe('core.crash_output')
    expect(String(logger.records[0]?.data.text).length).toBe(2_000)
  })

  test('日志系统建好之前的 JSONL fatal 记录也当崩溃留档', () => {
    const logger = createTestLogger()
    const sink = createCoreOutputSink(logger)
    sink.line('{"ts":1,"level":"error","event":"core.fatal","msg":"fatal","code":"kernel.unhandled_method"}')
    const record = logger.records.find((r) => r.level === 'error')
    expect(record?.data.event).toBe('core.crash_output')
    expect(String(record?.data.text)).toContain('core.fatal')
  })
})
