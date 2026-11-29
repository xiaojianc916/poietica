export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** 级别的唯一顺序表：过滤与运行时校验都从这里取，不要在别处再抄一份。 */
export const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error']

/**
 * 日志接口。实现在 @poietica/logging；msg 用英文短语，data 放结构化字段。
 *
 * 级别语义：
 * - debug：协议帧、流式 chunk、逐条工具增量等高频诊断 —— 生产环境不落盘；
 * - info：进程/会话生命周期、权限结果、一次性初始化 —— 生产可用；
 * - warn：可恢复异常；
 * - error：崩溃、握手失败、鉴权丢失等不可恢复错误。
 */
export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void
  info(msg: string, data?: Record<string, unknown>): void
  warn(msg: string, data?: Record<string, unknown>): void
  error(msg: string, data?: Record<string, unknown>): void
  /** 该级别当前是否会写进任何 sink。高频路径先用它跳过组包，别让 info 级别为 debug 付代价。 */
  enabled(level: LogLevel): boolean
  child(bindings: Record<string, unknown>): Logger
}

export const noopLogger: Logger = Object.freeze({
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  enabled: () => false,
  child: () => noopLogger,
})
