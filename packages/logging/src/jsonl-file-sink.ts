import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import path from 'node:path'
import { createJsonlBatcher, type PendingLine } from './jsonl-batch'
import type { LogRecord, LogSink } from './logger'

export interface JsonlFileSinkOptions {
  readonly file: string
  /** 单个文件的最大字节数，超过后轮转。默认 5 MB */
  readonly maxBytes?: number
  /** 保留的历史文件个数（file.1 … file.<keep>）。默认 3 */
  readonly keep?: number
  /**
   * 普通记录攒多久落一次盘（毫秒），默认 250。error 级记录、攒满 64 KB、`flush()` / `close()` 都立刻落盘；
   * 0 = 每条同步写。
   */
  readonly flushMs?: number
}

export interface JsonlFileSink extends LogSink {
  /** 把攒着的记录同步写盘：进程退出前（`process.on('exit')`）与崩溃处理里调用 */
  flush(): void
  close(): void
}

/**
 * 追加写 JSONL，**按批同步落盘**（批量写内核见 jsonl-batch.ts）。轮转：
 * file → file.1 → file.2 …，超出 keep 删最旧；一批记录跨过上限时在行边界切开，当前文件不超过
 * maxBytes。写入失败（磁盘满、文件被占用）丢弃这一批并在 stderr 提示一次，之后静默。
 *
 * 应用默认用 `dailyJsonlFileSink`（按本地日历日 + 保留窗口）；这个 sink 留给需要按大小封顶的场景。
 */
export function jsonlFileSink(o: JsonlFileSinkOptions): JsonlFileSink {
  const maxBytes = o.maxBytes ?? 5 * 1024 * 1024
  const keep = o.keep ?? 3
  let fd: number | null = null
  let size = 0

  const open = (): number => {
    mkdirSync(path.dirname(o.file), { recursive: true })
    const handle = openSync(o.file, 'a')
    size = statSync(o.file, { throwIfNoEntry: false })?.size ?? 0
    fd = handle
    return handle
  }

  const rotate = (): void => {
    if (fd !== null) {
      closeSync(fd)
      fd = null
    }
    rmSync(`${o.file}.${keep}`, { force: true })
    for (let i = keep - 1; i >= 1; i--) {
      if (existsSync(`${o.file}.${i}`)) renameSync(`${o.file}.${i}`, `${o.file}.${i + 1}`)
    }
    if (existsSync(o.file)) renameSync(o.file, `${o.file}.1`)
  }

  const append = (text: string, bytes: number): void => {
    writeSync(fd ?? open(), text)
    size += bytes
  }

  /** 按行边界分段写入：一批记录跨过 maxBytes 时先写满当前文件、轮转，再写剩下的 */
  const writeLines = (lines: readonly PendingLine[]): void => {
    if (fd === null) open()
    let segment = ''
    let segmentBytes = 0
    for (const line of lines) {
      const projected = size + segmentBytes
      if (projected > 0 && projected + line.bytes > maxBytes) {
        if (segmentBytes > 0) append(segment, segmentBytes)
        rotate()
        open()
        segment = ''
        segmentBytes = 0
      }
      segment += line.text
      segmentBytes += line.bytes
    }
    if (segmentBytes > 0) append(segment, segmentBytes)
  }

  const batcher = createJsonlBatcher({
    flushMs: o.flushMs ?? 250,
    onLines: writeLines,
    onError: () => undefined,
    label: o.file,
  })

  return {
    write(record: LogRecord) {
      batcher.write(record)
    },
    flush: batcher.flush,
    close() {
      batcher.close()
      if (fd !== null) {
        closeSync(fd)
        fd = null
      }
    },
  }
}
