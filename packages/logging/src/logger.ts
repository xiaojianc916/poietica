import type { Clock, Logger, LogLevel } from '@poietica/foundation'

export type LogRecord = Readonly<Record<string, unknown>> & {
  readonly ts: number
  readonly level: LogLevel
  readonly msg: string
  readonly event?: string
  readonly proc?: string
  readonly module?: string
  readonly scope?: string
  readonly traceId?: string
  readonly spanId?: string
  readonly parentSpanId?: string
  readonly sessionId?: string
  readonly turnId?: string
  readonly toolCallId?: string
  readonly durationMs?: number
  readonly status?: string
}

export interface LogSink {
  write(record: LogRecord): void
}

const ORDER: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 }
const RESERVED = new Set(['ts', 'level', 'msg'])
const CONTEXT_FIELDS = [
  'event',
  'proc',
  'module',
  'scope',
  'traceId',
  'spanId',
  'parentSpanId',
  'sessionId',
  'turnId',
  'toolCallId',
  'durationMs',
  'status',
] as const
const CONTEXT_ONLY = new Set<string>(CONTEXT_FIELDS)

export interface CreateLoggerOptions {
  readonly level: LogLevel | (() => LogLevel)
  readonly sinks: readonly LogSink[]
  readonly base?: Readonly<Record<string, unknown>>
  readonly clock?: Pick<Clock, 'now'>
}

function mergedBindings(
  bindings: readonly Readonly<Record<string, unknown>>[],
  data: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {}
  for (const layer of bindings) {
    for (const [key, value] of Object.entries(layer)) merged[key] = value
  }
  if (data !== undefined) for (const [k, v] of Object.entries(data)) if (!RESERVED.has(k)) merged[k] = v
  return merged
}

function recordOf(
  level: LogLevel,
  msg: string,
  bindings: readonly Readonly<Record<string, unknown>>[],
  data: Record<string, unknown> | undefined,
  ts: number,
): LogRecord {
  const merged = mergedBindings(bindings, data)
  const record: Record<string, unknown> = { ts, level }
  for (const key of CONTEXT_FIELDS) {
    const value = merged[key]
    if (value !== undefined) record[key] = value
  }
  record.msg = msg
  for (const [k, v] of Object.entries(merged)) {
    if (RESERVED.has(k) || CONTEXT_ONLY.has(k) || v === undefined) continue
    record[k] = v
  }
  return record as LogRecord
}

function writeAll(record: LogRecord, sinks: readonly LogSink[]): void {
  for (const sink of sinks) {
    try {
      sink.write(record)
    } catch {}
  }
}

export function createLogger(o: CreateLoggerOptions): Logger {
  const levelOf = typeof o.level === 'function' ? o.level : (): LogLevel => o.level as LogLevel
  const now = o.clock?.now ?? (() => Date.now())
  const enabled = (level: LogLevel): boolean => ORDER[level] >= ORDER[levelOf()]
  const make = (bindings: readonly Readonly<Record<string, unknown>>[]): Logger => {
    const emit = (level: LogLevel, msg: string, data: Record<string, unknown> | undefined): void => {
      if (!enabled(level)) return
      writeAll(recordOf(level, msg, bindings, data, now()), o.sinks)
    }
    return {
      debug: (msg, data) => emit('debug', msg, data),
      info: (msg, data) => emit('info', msg, data),
      warn: (msg, data) => emit('warn', msg, data),
      error: (msg, data) => emit('error', msg, data),
      enabled,
      child: (more) => make([...bindings, more]),
    }
  }
  return make(o.base === undefined ? [] : [o.base])
}
