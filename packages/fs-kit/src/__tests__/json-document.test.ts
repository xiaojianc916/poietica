import { afterEach, beforeEach, describe, expect, test, vi } from 'bun:test'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { noopLogger } from '@poietica/foundation'
import { z } from 'zod'
import { createJsonDocument, type JsonDocument } from '../json-document'

const schema = z.object({ a: z.number().default(1), b: z.string().default('x') })
type Value = z.infer<typeof schema>

let dir: string
let file: string

const makeDocument = (o: { debounceMs?: number } = {}): JsonDocument<Value> =>
  createJsonDocument({
    file,
    schema,
    defaults: () => ({ a: 0, b: 'default' }),
    logger: noopLogger,
    ...o,
  })

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'fs-kit-'))
  file = path.join(dir, 'doc.json')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('createJsonDocument', () => {
  test('坏 JSON 返回 defaults，原文件被改名为 *.corrupt-<数字>', async () => {
    await writeFile(file, '{ not json')
    const doc = makeDocument()
    expect(await doc.load()).toEqual({ a: 0, b: 'default' })
    expect((await readdir(dir)).filter((name) => /^doc\.json\.corrupt-\d+$/.test(name))).toHaveLength(1)
  })

  test('save 写盘失败 → reject，current() 退回上一份；链不被这次失败卡住', async () => {
    const blocker = path.join(dir, 'blocker')
    const doc = createJsonDocument({
      file: path.join(blocker, 'doc.json'),
      schema,
      defaults: () => ({ a: 0, b: 'default' }),
      logger: noopLogger,
    })
    await doc.load()
    await writeFile(blocker, 'not a directory')
    await expect(doc.save({ a: 1, b: 'one' })).rejects.toBeDefined()
    expect(doc.current()).toEqual({ a: 0, b: 'default' })

    await rm(blocker)
    await doc.save({ a: 2, b: 'two' })
    expect(JSON.parse(await readFile(path.join(blocker, 'doc.json'), 'utf8'))).toEqual({ a: 2, b: 'two' })
    expect(doc.current()).toEqual({ a: 2, b: 'two' })
  })

  test('flush 在写盘失败时不 reject（退出路径上逐个 flush）', async () => {
    const blocker = path.join(dir, 'blocker')
    const doc = createJsonDocument({
      file: path.join(blocker, 'doc.json'),
      schema,
      defaults: () => ({ a: 0, b: 'default' }),
      logger: noopLogger,
      debounceMs: 10_000,
    })
    await doc.load()
    await writeFile(blocker, 'not a directory')
    doc.saveDebounced({ a: 3, b: 'three' })
    await expect(doc.flush()).resolves.toBeUndefined()
  })

  test('saveDebounced 连续 3 次只落盘最后一次', async () => {
    const doc = makeDocument({ debounceMs: 20 })
    await doc.load()
    vi.useFakeTimers()
    try {
      doc.saveDebounced({ a: 1, b: 'one' })
      doc.saveDebounced({ a: 2, b: 'two' })
      doc.saveDebounced({ a: 3, b: 'three' })
      vi.advanceTimersByTime(30)
    } finally {
      vi.useRealTimers()
    }
    await doc.flush()
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ a: 3, b: 'three' })
  })
})
