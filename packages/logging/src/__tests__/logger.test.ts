import { describe, expect, test } from 'bun:test'
import type { LogLevel } from '@poietica/foundation'
import { createLogger, type LogSink } from '../logger'

function collectingSink(into: Array<Readonly<Record<string, unknown>>>): LogSink {
  return {
    write(record) {
      into.push(record)
    },
  }
}

describe('createLogger', () => {
  test('level 为 info 时 debug 被丢弃', () => {
    const records: Array<Readonly<Record<string, unknown>>> = []
    const logger = createLogger({ level: 'info', sinks: [collectingSink(records)] })
    logger.debug('d')
    logger.info('i')
    logger.warn('w')
    logger.error('e')
    expect(records.map((r) => r.level)).toEqual(['info', 'warn', 'error'])
  })

  test('level 传函数时每次写日志都重新读取', () => {
    let level: LogLevel = 'warn'
    const records: Array<Readonly<Record<string, unknown>>> = []
    const logger = createLogger({ level: () => level, sinks: [collectingSink(records)] })
    logger.info('hidden')
    expect(records).toHaveLength(0)
    level = 'debug'
    logger.debug('shown')
    expect(records.map((r) => r.msg)).toEqual(['shown'])
  })

  test('child 的绑定字段合并到记录顶层', () => {
    const records: Array<Readonly<Record<string, unknown>>> = []
    const logger = createLogger({ level: 'debug', base: { proc: 'test' }, sinks: [collectingSink(records)] })
    logger.child({ module: 'x' }).child({ scope: 'y' }).info('hello', { a: 1 })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ level: 'info', proc: 'test', module: 'x', scope: 'y', msg: 'hello', a: 1 })
  })

  test('一个 sink 抛错，另一个 sink 仍收到记录', () => {
    const records: Array<Readonly<Record<string, unknown>>> = []
    const throwing: LogSink = {
      write() {
        throw new Error('sink boom')
      },
    }
    const logger = createLogger({ level: 'debug', sinks: [throwing, collectingSink(records)] })
    expect(() => {
      logger.info('kept')
    }).not.toThrow()
    expect(records.map((r) => r.msg)).toEqual(['kept'])
  })
})
