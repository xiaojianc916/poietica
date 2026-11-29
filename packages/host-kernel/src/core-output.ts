import type { Logger } from '@poietica/foundation'
import { looksLikeCrashOutput } from '@poietica/process-kit'

/**
 * Core 的**意外输出**：stderr 上的行（原生库的打印、被 stdout 守卫改道的杂散输出、Bun 崩溃栈、
 * 参数错误）与 stdout 上不带帧前缀的杂散文本。Core 自己的结构化日志不经过这里 —— 它直接写
 * `logs/core-YYYY-MM-DD.jsonl`，Host 只把少量意外输出记进 main 日志，每个日志文件只有一个写者。
 *
 * 内容策略：意外输出里可能夹带模型/工具正文与用户路径，所以**默认不落原文** ——
 * 首次出现记一条 warn（只有流别与字节数），正常走 debug 元数据；命中崩溃形态的行才以 error
 * 留一条有界尾巴，保证真崩溃时还查得到原因。
 */
export interface CoreOutputSink {
  line(text: string): void
  stray(text: string): void
}

/** 单条意外输出最多记多少字符：一次失控的打印不该把日志撑满 */
const MAX_CHARS = 2_000

export function createCoreOutputSink(logger: Logger): CoreOutputSink {
  const log = logger.child({ scope: 'core-output' })
  let stderrSeen = false
  let stdoutSeen = false
  let crashLogged = false
  return {
    line(text) {
      const trimmed = text.trim()
      if (trimmed === '') return
      const bytes = Buffer.byteLength(trimmed)
      if (looksLikeCrashOutput(trimmed) && !crashLogged) {
        crashLogged = true
        log.error('core crashed output', {
          event: 'core.crash_output',
          stream: 'stderr',
          text: trimmed.slice(0, MAX_CHARS),
        })
        return
      }
      if (!stderrSeen) {
        stderrSeen = true
        log.warn('core wrote unexpected stderr output', { event: 'core.output.detected', stream: 'stderr', bytes })
      }
      log.debug('core unexpected output', { event: 'core.output', stream: 'stderr', bytes })
    },
    stray(text) {
      const trimmed = text.trim()
      if (trimmed === '') return
      const bytes = Buffer.byteLength(trimmed)
      if (!stdoutSeen) {
        stdoutSeen = true
        log.warn('core wrote stray stdout', { event: 'core.output.detected', stream: 'stdout', bytes })
      }
      log.debug('core unexpected output', { event: 'core.output', stream: 'stdout', bytes })
    },
  }
}
