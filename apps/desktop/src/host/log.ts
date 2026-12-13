/*
 * 外壳日志出口：nsh 的 TSX 只有 console（打包版进平台日志/滚动文件）。
 * 产品代码不直接调 console；由这里统一出口，后续可换成 hostd JSONL。
 */
export interface Logger {
  debug(message: string, data?: unknown): void
  info(message: string, data?: unknown): void
  warn(message: string, data?: unknown): void
  error(message: string, data?: unknown): void
}

export const logger: Logger = {
  debug: (message, data) => console.debug(message, data ?? ''),
  info: (message, data) => console.info(message, data ?? ''),
  warn: (message, data) => console.warn(message, data ?? ''),
  error: (message, data) => console.error(message, data ?? ''),
}
