/*
 * 外壳日志出口：nsh 的 TSX 只有 console（打包版进平台日志/滚动文件）。
 * 产品代码不直接调 console；由这里统一出口，后续可换成 hostd JSONL。
 * 形状与 @poietica/foundation 的 Logger 一致，RPC 等通用设施可以直接复用。
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface Logger {
  debug(message: string, data?: unknown): void
  info(message: string, data?: unknown): void
  warn(message: string, data?: unknown): void
  error(message: string, data?: unknown): void
  enabled(level: LogLevel): boolean
  child(bindings: Record<string, unknown>): Logger
}

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }
const MIN_LEVEL: LogLevel = process.env.POIETICA_LOG_LEVEL === 'debug' ? 'debug' : 'info'

function write(level: LogLevel, prefix: string, message: string, data?: unknown): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[MIN_LEVEL]) return
  const text = `${prefix}${message}`
  if (level === 'error') console.error(text, data ?? '')
  else if (level === 'warn') console.warn(text, data ?? '')
  else if (level === 'info') console.info(text, data ?? '')
  else console.debug(text, data ?? '')
}

function createLogger(prefix: string): Logger {
  return {
    debug: (message, data) => write('debug', prefix, message, data),
    info: (message, data) => write('info', prefix, message, data),
    warn: (message, data) => write('warn', prefix, message, data),
    error: (message, data) => write('error', prefix, message, data),
    enabled: (level) => LEVEL_ORDER[level] >= LEVEL_ORDER[MIN_LEVEL],
    child: (bindings) => createLogger(`${prefix}${formatBindings(bindings)} `),
  }
}

function formatBindings(bindings: Record<string, unknown>): string {
  const pairs = Object.entries(bindings).map(([key, value]) => `${key}=${String(value)}`)
  return pairs.length === 0 ? '' : `[${pairs.join(' ')}] `
}

export const logger: Logger = createLogger('')
