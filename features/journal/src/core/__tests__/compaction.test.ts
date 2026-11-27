import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AgentEvent, CommittedAgentEvent } from '@poietica/agent-model'
import { openDatabase } from '@poietica/storage-sqlite'
import { type CreateJournalOptions, createJournalRepository, journalMigrations } from '../index'

const at = '2026-11-26T00:00:00.000Z'

function repo(options: CreateJournalOptions = {}) {
  const db = openDatabase(':memory:')
  const moduleDb = db.forModule('journal')
  for (const migration of journalMigrations) moduleDb.exec(migration.sql)
  const service = createJournalRepository(moduleDb, options)
  return { db, moduleDb, service, dispose: () => db.close() }
}

interface ToolExtra {
  readonly output?: string
  readonly input?: unknown
  readonly pending?: true
}

/** 工具帧（入参在测试里只是一个普通对象，按帧的类型收口） */
type ToolFrameShape = Extract<CommittedAgentEvent, { type: 'item.started' }>['frame']

/** 工具帧的事件：运行中就是「中转站快照」，done 是终态 */
function toolEvent(
  type: 'item.started' | 'item.completed',
  frameId: string,
  state: 'running' | 'done',
  extra: ToolExtra = {},
): CommittedAgentEvent {
  const frame = {
    kind: 'tool',
    frameId,
    toolCallId: frameId,
    name: 'bash',
    state,
    ...(extra.input === undefined ? {} : { input: extra.input }),
    ...(extra.output === undefined ? {} : { output: extra.output }),
    ...(extra.pending === true ? { inputPending: true as const } : {}),
  } as unknown as ToolFrameShape
  return {
    type,
    durability: 'committed',
    schema: 1,
    at,
    turnId: 't1',
    stepId: 't1.0',
    itemId: frameId,
    frame,
  }
}

function textEvent(frameId: string, text: string): CommittedAgentEvent {
  return {
    type: 'item.started',
    durability: 'committed',
    schema: 1,
    at,
    turnId: 't1',
    stepId: 't1.0',
    itemId: frameId,
    frame: { kind: 'text', role: 'assistant', frameId, text },
  }
}

interface FrameView {
  readonly kind: string
  readonly output?: unknown
  readonly input?: unknown
  readonly inputPending?: boolean
  readonly state?: string
}

function frameOf(event: AgentEvent): FrameView {
  const frame = (event as { readonly frame?: FrameView }).frame
  if (frame === undefined) throw new Error('事件没有帧')
  return frame
}

describe('journal 里的运行中工具：只有调用记录', () => {
  test('同一 item 的累积输出快照只落一条调用记录；中间的照样发给实时通道，但不占 seq', () => {
    const t = repo()
    const first = t.service.appendAndStamp('th1', 'main', [
      toolEvent('item.started', 'tool.a', 'running', { input: { command: 'bun run all' }, output: 'a' }),
    ])
    expect(first[0]?.seq).toBe(1)

    /* 实测现场：一个 bash 调用 3.5 分钟发 4,088 条累积快照（77 MB）。这里用 40 条代表同一形状。 */
    const updates = Array.from({ length: 40 }, (_, i) =>
      toolEvent('item.started', 'tool.a', 'running', { output: 'x'.repeat(i * 100) }),
    )
    const stamped = t.service.appendAndStamp('th1', 'main', updates)
    expect(stamped).toHaveLength(40)
    expect(stamped.every((event) => event.seq === undefined)).toBe(true)
    expect(stamped.every((event) => event.threadId === 'th1')).toBe(true)

    const done = t.service.appendAndStamp('th1', 'main', [
      toolEvent('item.completed', 'tool.a', 'done', { output: 'final' }),
    ])
    expect(done[0]?.seq).toBe(2)

    /* 冷读只要「调用记录 + 终态」；编号连续，对账不受折叠影响 */
    const rows = t.service.read('th1', 'main', 0)
    expect(rows.map((event) => event.type)).toEqual(['item.started', 'item.completed'])
    expect(frameOf(rows[0]!)).toMatchObject({ state: 'running', input: { command: 'bun run all' } })
    /* 运行中的输出一张都不留 —— 那是实时画面的中间帧 */
    expect(frameOf(rows[0]!).output).toBeUndefined()
    expect(frameOf(rows[1]!).output).toBe('final')
    expect(t.service.integrity('th1', 'main')).toMatchObject({ ok: true, gaps: [] })
    t.dispose()
  })

  test('参数还在流的预览（inputPending）一条都不落；等参数齐了那一份才落库', () => {
    const t = repo()
    const previews = t.service.appendAndStamp('th1', 'main', [
      toolEvent('item.started', 'tool.p', 'running', { input: { command: 'ls' }, pending: true }),
      toolEvent('item.started', 'tool.p', 'running', { input: { command: 'ls -la' }, pending: true }),
    ])
    expect(previews.every((event) => event.seq === undefined)).toBe(true)
    expect(t.service.read('th1', 'main', 0)).toHaveLength(0)

    const canonical = t.service.appendAndStamp('th1', 'main', [
      toolEvent('item.started', 'tool.p', 'running', { input: { command: 'ls -la' } }),
    ])
    expect(canonical[0]?.seq).toBe(1)
    const rows = t.service.read('th1', 'main', 0)
    expect(rows).toHaveLength(1)
    expect(frameOf(rows[0]!)).toMatchObject({ state: 'running', input: { command: 'ls -la' } })
    expect(frameOf(rows[0]!).inputPending).toBeUndefined()
    t.dispose()
  })

  test('另一条 item 的第一份快照照常落库；已终态的工具不再收中间结果', () => {
    const t = repo()
    t.service.append('th1', 'main', [toolEvent('item.started', 'tool.a', 'running')])
    t.service.append('th1', 'main', [toolEvent('item.started', 'tool.b', 'running')])
    expect(t.service.latestSeq('th1', 'main')).toBe(2)
    t.service.append('th1', 'main', [toolEvent('item.completed', 'tool.b', 'done')])
    const late = t.service.appendAndStamp('th1', 'main', [toolEvent('item.started', 'tool.b', 'running')])
    /* 已经有调用记录的 item：这条只送不存（seq 不发） */
    expect(late[0]?.seq).toBeUndefined()
    expect(t.service.latestSeq('th1', 'main')).toBe(3)
    t.dispose()
  })
})

describe('journal 存量压缩', () => {
  /** 直接写旧的重复快照（没有 item_id 列的那种行），并把分段账本按压缩前的内容封好 */
  function legacy(t: ReturnType<typeof repo>) {
    const payloads = [1, 2, 3, 4].map((n) =>
      JSON.stringify(
        toolEvent('item.started', 'tool.legacy', 'running', {
          input: { command: `step-${n}` },
          output: 'y'.repeat(n * 3000),
        }),
      ),
    )
    const insert = t.moduleDb.prepare(
      `INSERT INTO journal_events (thread_id, agent_id, seq, type, durability, at, payload, omp_ref, segment_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1)`,
    )
    payloads.forEach((payload, index) => {
      insert.run('th1', 'main', index + 1, 'item.started', 'committed', at, payload)
    })
    const bytes = payloads.reduce((sum, payload) => sum + Buffer.byteLength(payload), 0)
    const checksum = createHash('sha256')
      .update(payloads.map((payload, index) => `${index + 1}\0${payload}\n`).join(''))
      .digest('hex')
    t.moduleDb
      .prepare(
        `INSERT INTO journal_segments
           (thread_id, agent_id, segment_id, start_seq, end_seq, event_count, bytes, checksum, state, created_at)
         VALUES ('th1', 'main', 1, 1, 4, 4, ?, ?, 'sealed', 0)`,
      )
      .run(bytes, checksum)
    return { bytes }
  }

  test('同一 item 只留一条调用记录（带入参、不带输出），其余折成身份；分段账本按现状重算', async () => {
    const t = repo()
    const legacyBytes = legacy(t).bytes
    expect(t.service.integrity('th1', 'main').ok).toBe(true)

    const result = await t.service.compact()
    /* 四条都被重写：三条折成身份，一条成为只带入参的调用记录 */
    expect(result.trimmed).toBe(4)
    expect(result.freed).toBeGreaterThan(0)

    const rows = t.service.read('th1', 'main', 0)
    expect(rows).toHaveLength(4)
    /* 运行中的输出一张都不留（最新的那一份也不留） */
    for (const row of rows) expect(frameOf(row).output).toBeUndefined()
    /* 前三条只剩身份：连入参都不留 */
    for (const row of rows.slice(0, 3)) expect(frameOf(row).input).toBeUndefined()
    /* 最后一条当调用记录：入参照旧，状态运行中 */
    expect(frameOf(rows[3]!)).toMatchObject({ state: 'running', input: { command: 'step-4' } })

    const integrity = t.service.integrity('th1', 'main')
    expect(integrity.ok).toBe(true)
    expect(integrity.segments[0]).toMatchObject({ state: 'sealed', events: 4 })
    expect(integrity.segments[0]?.bytes).toBeLessThan(legacyBytes)

    /* 规则版本记下了：再跑一次什么都不做（幂等） */
    expect(await t.service.compact()).toEqual({ trimmed: 0, spilled: 0, freed: 0 })
    t.dispose()
  })

  test('分段字节数按字节算：中文载荷不再被误判成 corrupt', () => {
    const t = repo({ maxEvents: 2 })
    t.service.append('th1', 'main', [textEvent('m1', '中文输出一段'), textEvent('m2', '再一段中文🙂')])
    const integrity = t.service.integrity('th1', 'main')
    expect(integrity.segments.map((segment) => segment.state)).toEqual(['sealed'])
    expect(integrity.ok).toBe(true)
    t.dispose()
  })

  test('过了校验的段从 corrupt 恢复；真坏的段仍然报校验和不符', () => {
    const t = repo({ maxEvents: 1 })
    t.service.append('th1', 'main', [textEvent('m1', '一句话')])
    t.moduleDb.prepare(`UPDATE journal_segments SET state = 'corrupt'`).run()
    expect(t.service.integrity('th1', 'main').segments[0]?.state).toBe('sealed')

    const tampered = JSON.stringify(textEvent('m1', '另一句话'))
    t.moduleDb.prepare(`UPDATE journal_events SET payload = ? WHERE thread_id = 'th1'`).run(tampered)
    const shrunk = Buffer.byteLength(tampered)
    t.moduleDb.prepare(`UPDATE journal_segments SET bytes = ?, state = 'sealed' WHERE thread_id = 'th1'`).run(shrunk)
    expect(t.service.integrity('th1', 'main').segments[0]?.issue).toBe('校验和不符')
    t.dispose()
  })
})

describe('journal 大载荷外置', () => {
  function blobsOf(dir: string): string[] {
    const out: string[] = []
    for (const bucket of readdirSync(dir)) {
      for (const name of readdirSync(path.join(dir, bucket))) out.push(name)
    }
    return out
  }

  test('超过门限的终态工具帧落盘，行里只留引用与预览；读回来形状不变', () => {
    const blobsDir = mkdtempSync(path.join(tmpdir(), 'journal-blobs-'))
    const t = repo({ blobsDir, blobThreshold: 256 })
    const big = 'Z'.repeat(4096)
    t.service.append('th1', 'main', [toolEvent('item.completed', 'tool.big', 'done', { output: big })])

    const row = t.moduleDb.prepare<{ payload: string }>('SELECT payload FROM journal_events').get()
    expect(row?.payload).not.toContain(big)
    expect(row?.payload).toContain('$journalBlob')
    expect(blobsOf(blobsDir)).toHaveLength(1)

    const rows = t.service.read('th1', 'main', 0)
    expect(frameOf(rows[0]!).output).toBe(big)
    /* 同一份字节只存一次 */
    t.service.append('th1', 'main', [toolEvent('item.completed', 'tool.big2', 'done', { output: big })])
    expect(blobsOf(blobsDir).length).toBeLessThanOrEqual(2)
    t.dispose()
    rmSync(blobsDir, { recursive: true, force: true })
  })

  test('blob 被删掉时降级成「载荷丢失」帧，不抛异常', () => {
    const blobsDir = mkdtempSync(path.join(tmpdir(), 'journal-blobs-'))
    const t = repo({ blobsDir, blobThreshold: 128 })
    t.service.append('th1', 'main', [toolEvent('item.completed', 'tool.gone', 'done', { output: 'Q'.repeat(2048) })])
    for (const bucket of readdirSync(blobsDir)) {
      for (const name of readdirSync(path.join(blobsDir, bucket))) rmSync(path.join(blobsDir, bucket, name))
    }
    const rows = t.service.read('th1', 'main', 0)
    expect(frameOf(rows[0]!)).toMatchObject({ kind: 'tool', state: 'error' })
    t.dispose()
    rmSync(blobsDir, { recursive: true, force: true })
  })

  test('sweep 只删没人引用的 blob', () => {
    const blobsDir = mkdtempSync(path.join(tmpdir(), 'journal-blobs-'))
    const t = repo({ blobsDir, blobThreshold: 128 })
    t.service.append('th1', 'main', [toolEvent('item.completed', 'tool.keep', 'done', { output: 'K'.repeat(1024) })])
    /* 一个分桶里的孤儿：内容没被任何事件引用 */
    mkdirSync(path.join(blobsDir, 'ab'), { recursive: true })
    writeFileSync(path.join(blobsDir, 'ab', `${'a'.repeat(64)}.json`), '{}')
    const swept = t.service.sweepBlobs()
    expect(swept).toEqual({ deleted: 1, bytes: 2 })
    expect(frameOf(t.service.read('th1', 'main', 0)[0]!).output).toBe('K'.repeat(1024))
    t.dispose()
    rmSync(blobsDir, { recursive: true, force: true })
  })
})
