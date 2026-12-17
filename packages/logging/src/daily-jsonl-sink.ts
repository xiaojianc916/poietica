import { closeSync, type Dirent, mkdirSync, openSync, readdirSync, unlinkSync, writeSync } from 'node:fs'
import path from 'node:path'
import { createJsonlBatcher, type PendingLine } from './jsonl-batch'
import { localLogDate, logDateOfName } from './log-date'
import type { LogRecord, LogSink } from './logger'

function isMissingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

function removeExpiredFile(
  dir: string,
  entry: Dirent,
  pattern: RegExp,
  cutoff: string,
  warn: (error: unknown) => void,
): void {
  pattern.lastIndex = 0
  if (!pattern.test(entry.name)) return
  const date = logDateOfName(entry.name)
  if (date === undefined || date >= cutoff) return
  try {
    unlinkSync(path.join(dir, entry.name))
  } catch (error) {
    if (!isMissingFile(error)) warn(error)
  }
}

function removeExpired(dir: string, pattern: RegExp, cutoff: string, warn: (error: unknown) => void): void {
  let entries: Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (!isMissingFile(error)) warn(error)
    return
  }
  for (const entry of entries) if (entry.isFile()) removeExpiredFile(dir, entry, pattern, cutoff, warn)
}

export interface DailyJsonlFileSinkOptions {
  readonly prefix: string
  readonly retentionDays?: number
  readonly flushMs?: number
  readonly cleanupDelayMs?: number
  readonly retentionPattern?: RegExp
  readonly now?: () => Date
}

export interface DailyJsonlFileSink extends LogSink {
  flush(): void
  close(): void
  cleanup(): void
}

export function dailyJsonlFileSink(o: DailyJsonlFileSinkOptions): DailyJsonlFileSink {
  const now = o.now ?? (() => new Date())
  const retentionDays = Math.max(1, Math.trunc(o.retentionDays ?? 7))
  const dir = path.dirname(o.prefix)
  const base = path.basename(o.prefix)
  const defaultPattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d{4}-\\d{2}-\\d{2}\\.jsonl$`)
  const retentionPattern = o.retentionPattern ?? defaultPattern
  let fd: number | null = null
  let openPath: string | null = null
  let warned = false
  let closed = false

  const fileNameOf = (date: string): string => `${o.prefix}-${date}.jsonl`

  const warnOnce = (e: unknown): void => {
    if (warned) return
    warned = true
    process.stderr.write(`[logging] ${o.prefix}：${String(e)}\n`)
  }

  const openFor = (file: string): number => {
    if (fd !== null && openPath === file) return fd
    if (fd !== null) {
      closeSync(fd)
      fd = null
      openPath = null
    }
    mkdirSync(dir, { recursive: true })
    fd = openSync(file, 'a')
    openPath = file
    return fd
  }

  const writeLines = (lines: readonly PendingLine[]): void => {
    const groups = new Map<string, PendingLine[]>()
    for (const line of lines) {
      const group = groups.get(line.date)
      if (group === undefined) groups.set(line.date, [line])
      else group.push(line)
    }
    for (const [date, group] of groups) {
      const file = fileNameOf(date)
      const handle = openFor(file)
      writeSync(handle, group.map((line) => line.text).join(''))
    }
  }

  const batcher = createJsonlBatcher({
    flushMs: o.flushMs ?? 250,
    onLines: writeLines,
    date: () => localLogDate(now()),
    label: o.prefix,
  })

  const cleanup = (): void => {
    const today = now()
    const cutoff = localLogDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (retentionDays - 1)))
    removeExpired(dir, retentionPattern, cutoff, warnOnce)
  }

  const cleanupTimer = setTimeout(() => {
    try {
      cleanup()
    } catch (e) {
      warnOnce(e)
    }
  }, o.cleanupDelayMs ?? 60_000)
  cleanupTimer.unref()

  return {
    write(record: LogRecord) {
      if (closed) return
      batcher.write(record)
    },
    flush: batcher.flush,
    close() {
      if (closed) return
      closed = true
      clearTimeout(cleanupTimer)
      batcher.close()
      if (fd !== null) {
        closeSync(fd)
        fd = null
        openPath = null
      }
    },
    cleanup,
  }
}
