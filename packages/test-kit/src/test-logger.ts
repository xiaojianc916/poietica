import type { Logger, LogLevel } from '@poietica/foundation'

export interface TestLogRecord {
  readonly level: LogLevel
  readonly msg: string
  readonly data: Readonly<Record<string, unknown>>
}

export interface TestLogger extends Logger {
  readonly records: TestLogRecord[]
  at(level: LogLevel): TestLogRecord[]
}

export function createTestLogger(): TestLogger {
  const records: TestLogRecord[] = []
  const verbose = process.env.POIETICA_TEST_LOG === '1'
  const make = (bindings: Readonly<Record<string, unknown>>): TestLogger => {
    const emit = (level: LogLevel, msg: string, data?: Record<string, unknown>): void => {
      const record = { level, msg, data: { ...bindings, ...(data ?? {}) } }
      records.push(record)
      if (verbose) console.log(`[${level}] ${msg}`, record.data)
    }
    return {
      records,
      at: (level) => records.filter((r) => r.level === level),
      debug: (msg, data) => emit('debug', msg, data),
      info: (msg, data) => emit('info', msg, data),
      warn: (msg, data) => emit('warn', msg, data),
      error: (msg, data) => emit('error', msg, data),
      enabled: () => true,
      child: (more) => make({ ...bindings, ...more }),
    }
  }
  return make({})
}
