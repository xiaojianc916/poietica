import { closeSync, type Dirent, mkdirSync, openSync, readdirSync, unlinkSync, writeSync } from 'node:fs'
import path from 'node:path'
import { createJsonlBatcher, type PendingLine } from './jsonl-batch'
import { localLogDate, logDateOfName } from './log-date'
import type { LogRecord, LogSink } from './logger'

function isMissingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

/** 删一个过期文件；不存在视为已完成，其它失败只报一次 */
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

/** 只删本前缀族里日期早于 cutoff 的文件；目录不存在视为没有可清的东西 */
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
  /** 文件前缀（不含扩展名），例如 `<logsDir>/main` → `main-2026-11-29.jsonl` */
  readonly prefix: string
  /** 保留最近多少个本地日历日（含今天）。默认 7，最小 1 */
  readonly retentionDays?: number
  /** 普通记录攒多久落一次盘（毫秒），默认 250；error 级记录当场落盘；0 = 每条同步写 */
  readonly flushMs?: number
  /** 启动后多久清一次旧文件，默认 60 秒；0 = 立刻（测试用）。清理失败只写 stderr，不抛错 */
  readonly cleanupDelayMs?: number
  /**
   * 清理时匹配的文件名（默认 `<basename(prefix)>-YYYY-MM-DD.jsonl`）。
   * 多进程共用一个前缀族时传入整族正则，例如 `/^runtime-.*-\d{4}-\d{2}-\d{2}\.jsonl$/`。
   */
  readonly retentionPattern?: RegExp
  /** 测试注入的本地时间 */
  readonly now?: () => Date
}

export interface DailyJsonlFileSink extends LogSink {
  /** 把攒着的记录同步写盘 */
  flush(): void
  close(): void
  /** 当前日期对应的文件（用于启动失败时在界面上指路） */
  currentFile(): string
  /** 立即执行一次保留窗口清理（定时器与测试共用） */
  cleanup(): void
}

/**
 * 按**本机本地日历日**写 JSONL：`<prefix>-YYYY-MM-DD.jsonl`。
 * - 跨午夜按记录日期分组写，不把昨天的记录写进今天的文件；
 * - 批量落盘（批量写内核见 jsonl-batch.ts），error 级记录当场落盘；
 * - 启动后延迟 `cleanupDelayMs` 清理本前缀族里早于保留窗口的文件，只删文件名日期能解析且合法的那些；
 * - 写入/清理失败都不打断主流程，stderr 提示一次。
 *
 * 每个进程只写自己的前缀（Host `main`、Core `core`、Runtime `runtime-<pid>`），避免多个写者交错。
 */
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

  /** 一批记录按日期分组；同一天一次 writeSync，跨午夜时各写各的文件 */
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
    onError: () => undefined,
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
    currentFile() {
      return openPath ?? fileNameOf(localLogDate(now()))
    },
    cleanup,
  }
}
