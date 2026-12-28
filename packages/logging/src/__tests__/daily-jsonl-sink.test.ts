import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { dailyJsonlFileSink } from '../daily-jsonl-sink'

const dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'poietica-daily-log-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function linesOf(file: string): string[] {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => (JSON.parse(line) as { msg: string }).msg)
}

describe('dailyJsonlFileSink', () => {
  test('按本地日历日命名；flush 前不落盘', () => {
    const prefix = path.join(tempDir(), 'main')
    const now = (): Date => new Date(2026, 4, 5, 2, 46)
    const sink = dailyJsonlFileSink({ prefix, now, flushMs: 60_000, cleanupDelayMs: 60_000 })
    const file = path.join(path.dirname(prefix), 'main-2026-05-05.jsonl')
    sink.write({ ts: 1, level: 'info', msg: 'a' })
    expect(linesOf(file)).toEqual([])
    sink.flush()
    expect(linesOf(file)).toEqual(['a'])
    sink.close()
  })

  test('跨午夜按记录日期分组，各写各的文件', () => {
    const prefix = path.join(tempDir(), 'main')
    let day = new Date(2026, 4, 5, 23, 59)
    const sink = dailyJsonlFileSink({ prefix, now: () => day, flushMs: 60_000 })
    sink.write({ ts: 1, level: 'info', msg: 'day1' })
    day = new Date(2026, 4, 6, 0, 1)
    sink.write({ ts: 2, level: 'info', msg: 'day2' })
    sink.flush()
    expect(linesOf(path.join(path.dirname(prefix), 'main-2026-05-05.jsonl'))).toEqual(['day1'])
    expect(linesOf(path.join(path.dirname(prefix), 'main-2026-05-06.jsonl'))).toEqual(['day2'])
    sink.close()
  })

  test('只清理本前缀族、早于保留窗口的文件', () => {
    const dir = tempDir()
    const prefix = path.join(dir, 'main')
    for (const name of [
      'main-2026-05-01.jsonl',
      'main-2026-05-02.jsonl',
      'main-2026-05-08.jsonl',
      'other-2026-05-01.jsonl',
      'main.log',
    ]) {
      writeFileSync(path.join(dir, name), '{}\n')
    }
    const sink = dailyJsonlFileSink({
      prefix,
      now: () => new Date(2026, 4, 8, 12, 0),
      cleanupDelayMs: 60_000,
    })
    sink.cleanup()
    expect(readdirSync(dir).sort()).toEqual([
      'main-2026-05-02.jsonl',
      'main-2026-05-08.jsonl',
      'main.log',
      'other-2026-05-01.jsonl',
    ])
    sink.close()
  })

  test('写不进去（路径被占用）不抛错', () => {
    const blocker = path.join(tempDir(), 'blocked')
    writeFileSync(blocker, 'x')
    const sink = dailyJsonlFileSink({ prefix: path.join(blocker, 'main'), cleanupDelayMs: 60_000 })
    expect(() => {
      sink.write({ ts: 1, level: 'error', msg: 'boom' })
    }).not.toThrow()
    sink.close()
  })

  test('close 幂等，且把攒着的记录写完', () => {
    const prefix = path.join(tempDir(), 'main')
    const sink = dailyJsonlFileSink({ prefix, now: () => new Date(2026, 4, 5), flushMs: 60_000 })
    sink.write({ ts: 1, level: 'info', msg: 'kept' })
    sink.close()
    sink.close()
    expect(linesOf(path.join(path.dirname(prefix), 'main-2026-05-05.jsonl'))).toEqual(['kept'])
  })
})
