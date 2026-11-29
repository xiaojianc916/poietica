/*
 * 渲染进程的日志 sink：内核日志写进 devtools console，落盘由 platform 的 log.write 完成。
 * console 是渲染层唯一可用的输出通道，本文件在 biome.json 里按精确路径豁免 noConsole。
 */
import type { Logger, LogLevel } from '@poietica/foundation'

export interface UiLogEntry {
  readonly ts: number
  readonly level: LogLevel
  readonly scope: string
  readonly message: string
  readonly data?: Record<string, unknown>
}
export interface UiLogging {
  readonly logger: Logger
  /** platform 的 ui 功能在 setup 时接上；接上之前的日志先缓存（最多 500 条）。 */
  setSink(sink: (entries: readonly UiLogEntry[]) => void): void
  level(): LogLevel
  setLevel(level: LogLevel): void
}
export interface UiLoggingOptions {
  /** 打包版由宿主传 info：debug 只在开发版生成，不占 IPC、也不落盘 */
  readonly level?: LogLevel
}
const BUFFER_MAX = 500
const FLUSH_MS = 1_000
const ORDER: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 }

export function createUiLogging(o: UiLoggingOptions = {}): UiLogging {
  let level: LogLevel = o.level ?? 'debug'
  let sink: ((entries: readonly UiLogEntry[]) => void) | undefined
  let buffer: UiLogEntry[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const enabled = (candidate: LogLevel): boolean => ORDER[candidate] >= ORDER[level]
  const flush = (): void => {
    timer = undefined
    if (sink === undefined || buffer.length === 0) return
    const batch = buffer
    buffer = []
    sink(batch)
  }
  const write = (
    candidate: LogLevel,
    bindings: Record<string, unknown>,
    message: string,
    data?: Record<string, unknown>,
  ): void => {
    if (!enabled(candidate)) return
    const scope = String(bindings.feature ?? bindings.scope ?? 'ui')
    buffer.push({ ts: Date.now(), level: candidate, scope, message, ...(data === undefined ? {} : { data }) })
    if (buffer.length > BUFFER_MAX) buffer = buffer.slice(-BUFFER_MAX)
    if (candidate === 'error' || candidate === 'warn') console[candidate](`[${scope}] ${message}`, data ?? '')
    if (timer === undefined) timer = setTimeout(flush, FLUSH_MS)
  }
  const make = (bindings: Record<string, unknown>): Logger => ({
    debug: (m, d) => write('debug', bindings, m, d),
    info: (m, d) => write('info', bindings, m, d),
    warn: (m, d) => write('warn', bindings, m, d),
    error: (m, d) => write('error', bindings, m, d),
    enabled,
    child: (b) => make({ ...bindings, ...b }),
  })
  return {
    logger: make({}),
    setSink: (s) => {
      sink = s
      flush()
    },
    level: () => level,
    setLevel: (next) => {
      level = next
    },
  }
}
