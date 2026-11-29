import type { Clock, Logger, LogLevel } from '@poietica/foundation'

/**
 * 一条日志记录：`ts/level/msg` 是必需字段，关联字段有则出现在顶层。
 * 顺序固定的关联字段让 `jq` / 日志查看器不用猜；其余业务字段仍平铺在后面。
 */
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
  /** 写一条记录。实现负责脱敏（redactSecrets）并且不得抛错 */
  write(record: LogRecord): void
}

const ORDER: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 }
const RESERVED = new Set(['ts', 'level', 'msg'])
/** 有则提升到顶层、且顺序固定的关联字段。绑定与 data 里出现同名键时都落到这些格。 */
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
  /** 当前级别；传函数时每次写日志都读取一次，便于运行时调整级别而不重建 logger */
  readonly level: LogLevel | (() => LogLevel)
  readonly sinks: readonly LogSink[]
  /** 每条记录都带的字段，例如 { proc: 'host', pid: 1234 } */
  readonly base?: Readonly<Record<string, unknown>>
  readonly clock?: Pick<Clock, 'now'>
}

/**
 * 一条日志记录：时间、级别、关联字段、正文、其余业务字段。
 * 绑定先、data 后（data 覆盖同名字段）；ts/level/msg 保留字一律不覆盖；undefined 一律丢弃。
 */
function recordOf(
  level: LogLevel,
  msg: string,
  bindings: Readonly<Record<string, unknown>>,
  data: Record<string, unknown> | undefined,
  ts: number,
): LogRecord {
  const merged: Record<string, unknown> = { ...bindings }
  if (data !== undefined) for (const [k, v] of Object.entries(data)) if (!RESERVED.has(k)) merged[k] = v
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

/** 交给每一个 sink；sink 约定不抛错，万一抛了也不能让日志打断业务 */
function writeAll(record: LogRecord, sinks: readonly LogSink[]): void {
  for (const sink of sinks) {
    try {
      sink.write(record)
    } catch {
      // 吞掉：日志写失败不该冒到调用方
    }
  }
}

export function createLogger(o: CreateLoggerOptions): Logger {
  const levelOf = typeof o.level === 'function' ? o.level : (): LogLevel => o.level as LogLevel
  const now = o.clock?.now ?? (() => Date.now())
  const enabled = (level: LogLevel): boolean => ORDER[level] >= ORDER[levelOf()]
  const make = (bindings: Readonly<Record<string, unknown>>): Logger => {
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
      child: (more) => make({ ...bindings, ...more }),
    }
  }
  return make({ ...(o.base ?? {}) })
}
