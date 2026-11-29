import type { LogRecord } from './logger'
import { redactSecrets } from './redact'

/** 攒到这么多字节就不等定时器了：一次突发不至于在内存里堆太多 */
const FLUSH_BYTES = 64 * 1024

export interface PendingLine {
  readonly text: string
  readonly bytes: number
  /** 本地日历日（`localLogDate`）；大小轮换的 sink 忽略它 */
  readonly date: string
}

export interface JsonlBatcherOptions {
  /** 普通记录攒多久落一次盘（毫秒）；0 = 每条同步写。error 级记录永远当场落盘。 */
  readonly flushMs: number
  readonly onLines: (lines: readonly PendingLine[]) => void
  readonly onError: (error: unknown) => void
  /** 记录写入时的本地日期；缺省为空串（大小轮换用不到日期） */
  readonly date?: () => string
  /** 写失败时 stderr 提示里带上的文件/前缀名 */
  readonly label?: string
}

export interface JsonlBatcher {
  write(record: LogRecord): void
  /** 把攒着的记录同步写盘 */
  flush(): void
  close(): void
}

/**
 * JSONL 的批量写内核：脱敏 + 序列化 + 攒批 + error 立即落盘。
 * Host 的 sink 跑在 Electron 主线程上，每条日志一次系统调用（杀软实时扫描时更慢），
 * 突发几百条就是界面卡顿；崩溃安全的取舍是 error 级当场落盘、flush() 交给退出钩子，
 * 只有被强杀才可能丢掉最后 250ms 的 info / debug。
 */
export function createJsonlBatcher(o: JsonlBatcherOptions): JsonlBatcher {
  const date = o.date ?? (() => '')
  let pending: PendingLine[] = []
  let pendingBytes = 0
  let warned = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const warnOnce = (e: unknown): void => {
    if (warned) return
    warned = true
    process.stderr.write(`[logging] 无法写入${o.label === undefined ? '日志' : ` ${o.label}`}：${String(e)}\n`)
  }

  const drain = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (pending.length === 0) return
    const lines = pending
    pending = []
    pendingBytes = 0
    try {
      o.onLines(lines)
    } catch (e) {
      warnOnce(e)
      o.onError(e)
    }
  }

  return {
    write(record) {
      let text: string
      try {
        text = `${JSON.stringify(redactSecrets(record))}\n`
      } catch (e) {
        warnOnce(e)
        o.onError(e)
        return
      }
      const bytes = Buffer.byteLength(text)
      pending.push({ text, bytes, date: date() })
      pendingBytes += bytes
      if (o.flushMs === 0 || record.level === 'error' || pendingBytes >= FLUSH_BYTES) {
        drain()
      } else if (timer === null) {
        timer = setTimeout(drain, o.flushMs)
        // 定时器不挂住进程：退出时由 flush() / close() 收尾
        timer.unref()
      }
    },
    flush: drain,
    close: drain,
  }
}
