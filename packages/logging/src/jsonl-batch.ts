import type { LogRecord } from './logger'
import { redactSecrets } from './redact'

const FLUSH_BYTES = 64 * 1024

export interface PendingLine {
  readonly text: string
  readonly bytes: number
  readonly date: string
}

export interface JsonlBatcherOptions {
  readonly flushMs: number
  readonly onLines: (lines: readonly PendingLine[]) => void
  readonly date: () => string
  readonly label: string
}

export interface JsonlBatcher {
  write(record: LogRecord): void
  flush(): void
  close(): void
}

export function createJsonlBatcher(o: JsonlBatcherOptions): JsonlBatcher {
  let pending: PendingLine[] = []
  let pendingBytes = 0
  let warned = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const warnOnce = (e: unknown): void => {
    if (warned) return
    warned = true
    process.stderr.write(`[logging] 无法写入 ${o.label}：${String(e)}\n`)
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
    }
  }

  return {
    write(record) {
      let text: string
      try {
        text = `${JSON.stringify(redactSecrets(record))}\n`
      } catch (e) {
        warnOnce(e)
        return
      }
      const bytes = Buffer.byteLength(text)
      pending.push({ text, bytes, date: o.date() })
      pendingBytes += bytes
      if (o.flushMs === 0 || record.level === 'error' || pendingBytes >= FLUSH_BYTES) {
        drain()
      } else if (timer === null) {
        timer = setTimeout(drain, o.flushMs)
        timer.unref()
      }
    },
    flush: drain,
    close: drain,
  }
}
