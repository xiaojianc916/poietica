import { createHash } from 'node:crypto'
import type { AgentEvent, TranscriptFrame } from '@poietica/agent-model'
import { defineCoreModule } from '@poietica/core-kernel'
import { type Logger, noopLogger } from '@poietica/foundation'
import type { ModuleDatabase } from '@poietica/storage-sqlite'
import { type JournalIntegrity, type JournalSegment, type JournalService, JournalServiceToken } from '../core-api'
import { type JournalBlobRef, type JournalBlobStore, journalBlobStore } from './blobs'

interface EventRow {
  readonly payload: string
}

interface QueryRow {
  readonly thread_id: string
  readonly payload: string
}

interface SegmentRow {
  readonly segment_id: number
  readonly start_seq: number
  readonly end_seq: number | null
  readonly event_count: number
  readonly bytes: number
  readonly checksum: string | null
  readonly state: 'open' | 'sealed' | 'corrupt'
}

interface EventStats {
  readonly count: number
  readonly start: number | null
  readonly end: number | null
  readonly bytes: number
}

/** 压缩要看的行：只取超过小事件门限的那几行，短事件没有折叠价值 */
interface HeavyRow {
  readonly seq: number
  readonly type: string
  readonly bytes: number
  readonly payload: string
}

/** 一次 append 的段游标：段号、已写条数、已写字节 */
interface AppendCursor {
  seq: number
  segment: SegmentRow | undefined
  count: number
  bytes: number
}

/** 存量压缩的累计账 */
interface CompactionTally {
  trimmed: number
  spilled: number
  freed: number
}

/** 行里那份外置引用的形状：留着身份字段，blob 不在盘上时还能给出一个「载荷丢失」的帧 */
interface StoredFrameRef extends JournalBlobRef {
  readonly kind: string
  readonly frameId: string
  readonly toolCallId?: string
  readonly name?: string
  readonly state?: string
}

const COLUMNS = 'thread_id, agent_id, seq, payload'
const DEFAULT_MAX_EVENTS = 1_000
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024
/** 单条事件超过这么大就把工具帧外置（ADR-005）：行里只留引用与预览 */
const DEFAULT_BLOB_THRESHOLD = 64 * 1024
/** 预览留多少字：人看得出是哪次调用就够了 */
const PREVIEW_CHARS = 160
/** 折叠只改写压缩得动的东西：item.started 一律看，其他帧只在外置门限之上才看 */
const TRIM_FLOOR_BYTES = 2_048
/** 存量压缩一次拿多少条：一条 2 MB 的载荷 × 400 条仍在可控内存里 */
const COMPACT_CHUNK = 400
/** 存量压缩的规则版本：规则变了就加一，启动时再压一遍（压缩是幂等的） */
const COMPACTION_VERSION = 2
/** 行里引用的 hash 形态（不拿任意字符串拼路径） */
const BLOB_REF_IN_PAYLOAD = /"\$journalBlob":"([0-9a-f]{64})"/g

type FrameEvent = Extract<AgentEvent, { type: 'item.started' | 'item.completed' | 'item.failed' }>
type ToolFrame = Extract<TranscriptFrame, { kind: 'tool' }>

const isFrameEvent = (event: AgentEvent): event is FrameEvent =>
  event.type === 'item.started' || event.type === 'item.completed' || event.type === 'item.failed'

/**
 * 事件里的帧；没有（老行、被裁剪过的坏载荷）就是 undefined。
 * 类型上 item.* 必带 frame，这里仍然按「可能没有」处理：写路径不该因为一条畸形事件抛出去。
 */
const frameOf = (event: AgentEvent): TranscriptFrame | undefined => {
  if (!isFrameEvent(event)) return undefined
  const frame = (event as { readonly frame?: unknown }).frame
  return frame !== null && typeof frame === 'object' ? event.frame : undefined
}

const toolFrameOf = (event: AgentEvent): ToolFrame | undefined => {
  const frame = frameOf(event)
  return frame !== undefined && frame.kind === 'tool' ? frame : undefined
}

/**
 * 运行中工具帧的**调用记录**：身份 + 入参 + 意图，别的都不要。
 *
 * 工具的输出是运行中的瞬态（omp 会话文件才是它的主人），Journal 只记「这次调用发生过、参数是什么」；
 * 结果由终态的 `item.completed` 记录，它带着完整产出。运行中的每一份「累积输出快照」没有产品意义 ——
 * 它只是实时画面的中间帧。
 */
const callRecordOf = (frame: ToolFrame): ToolFrame => {
  const { output: _output, progress: _progress, error: _error, inputPending: _inputPending, ...kept } = frame
  return { ...kept, state: 'running' }
}

/** 被后来者取代的快照只留身份：连入参都不留（同一 item 的调用记录只留一份） */
const identityFrameOf = (frame: ToolFrame): ToolFrame => ({
  kind: 'tool',
  frameId: frame.frameId,
  toolCallId: frame.toolCallId,
  name: frame.name,
  state: 'running',
})

/** 运行中工具的中间结果：整格覆盖的累积快照，同一 item 再来一条只是「更新」不是「记录」 */
const isRunningToolSnapshot = (event: AgentEvent): boolean => {
  const frame = toolFrameOf(event)
  return frame !== undefined && frame.state === 'running'
}

/** 参数还在流的那一份（`inputPending`）：只是预览，没有记录价值 */
const isInputPreview = (event: AgentEvent): boolean => {
  const frame = toolFrameOf(event)
  return frame !== undefined && frame.state === 'running' && frame.inputPending === true
}

/** 解析一条帧事件；坏载荷返回 undefined（留给 integrity 去报，压缩不替它下结论） */
const parseFrameEvent = (payload: string): FrameEvent | undefined => {
  try {
    const parsed = JSON.parse(payload) as AgentEvent
    return isFrameEvent(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * 一行 item.started 当「调用记录」的优先级：参数流着的 0，没入参的 1，入参齐备的 2。
 * 不是运行中的工具帧返回 null。
 */
const carrierRankOf = (payload: string): number | null => {
  const event = parseFrameEvent(payload)
  if (event === undefined) return null
  const frame = toolFrameOf(event)
  if (frame === undefined || frame.state !== 'running') return null
  if (frame.inputPending === true) return 0
  return frame.input === undefined ? 1 : 2
}

export interface CreateJournalOptions {
  /** 一个分段最多多少条事件；到达后封段。缺省 1000。 */
  readonly maxEvents?: number
  /** 一个分段最多多少字节；到达后封段。缺省 2 MiB。 */
  readonly maxBytes?: number
  /** 大载荷的去处（ADR-005）；不给就不外置，全部留在行里 */
  readonly blobsDir?: string
  /** 单条事件超过多少字节开始外置；缺省 64 KiB（测试用小值） */
  readonly blobThreshold?: number
  /** 写失败 / blob 缺失要留痕 */
  readonly logger?: Logger
}

/** 存量压缩的账单 */
export interface JournalCompaction {
  /** 被折叠成「只留身份」的运行中快照条数 */
  readonly trimmed: number
  /** 被外置到 blob 的事件条数 */
  readonly spilled: number
  /** 这一轮少占的字节数（行内载荷的减少量） */
  readonly freed: number
}

export interface JournalRepository extends JournalService {
  /**
   * 一次性压缩存量（幂等，按 `COMPACTION_VERSION` 只跑一遍）：
   * 1. 回填既有行的 `item_id`；
   * 2. 被后来者取代的运行中工具快照只留身份（累积输出丢掉，最新的那一份保持完整）；
   * 3. 超过门限的工具帧外置到 blob；
   * 4. 重算受影响分段的字节数与校验和（分段是完整性单位，不能留旧账）。
   */
  compact(): Promise<JournalCompaction>
  /** 删掉没有任何事件再引用的 blob（删线程、压缩之后就靠它收尾） */
  sweepBlobs(): { readonly deleted: number; readonly bytes: number }
}

/**
 * Journal 的存储（ADR-005）。committed 事件按 (threadId, agentId, seq) 追加；
 * payload 存整条 AgentEvent（含 envelope）；ompRef 单独一列供将来按 omp 条目回查。
 *
 * 事件同时归入分段：段满后封段并记录校验和，启动对账可逐段校验。分段只是完整性单位，
 * 读取仍按 seq 走同一张表，不改变对外语义。
 *
 * 两条「写的时候就把体积按住」的规矩，见 `appendAndStamp` 与 `writeCommitted`。
 */
export function createJournalRepository(db: ModuleDatabase, options: CreateJournalOptions = {}): JournalRepository {
  const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const blobThreshold = options.blobThreshold ?? DEFAULT_BLOB_THRESHOLD
  const logger = options.logger ?? noopLogger
  const store: JournalBlobStore | null =
    options.blobsDir === undefined ? null : journalBlobStore(options.blobsDir, logger)

  const latest = db.prepare<{ seq: number | null }>(
    'SELECT MAX(seq) AS seq FROM journal_events WHERE thread_id = ? AND agent_id = ?',
  )
  const insert = db.prepare(
    `INSERT INTO journal_events (thread_id, agent_id, seq, type, durability, at, payload, omp_ref, segment_id, item_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const read = db.prepare<EventRow>(
    `SELECT ${COLUMNS} FROM journal_events WHERE thread_id = ? AND agent_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`,
  )
  const clearEvents = db.prepare('DELETE FROM journal_events WHERE thread_id = ?')
  const clearSegments = db.prepare('DELETE FROM journal_segments WHERE thread_id = ?')
  const openSegment = db.prepare<SegmentRow>(
    `SELECT segment_id, start_seq, end_seq, event_count, bytes, checksum, state
     FROM journal_segments WHERE thread_id = ? AND agent_id = ? AND state = 'open'
     ORDER BY segment_id DESC LIMIT 1`,
  )
  const nextSegmentId = db.prepare<{ id: number | null }>(
    'SELECT MAX(segment_id) AS id FROM journal_segments WHERE thread_id = ? AND agent_id = ?',
  )
  const createSegment = db.prepare(
    `INSERT INTO journal_segments
       (thread_id, agent_id, segment_id, start_seq, end_seq, event_count, bytes, checksum, state, created_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, NULL, 'open', ?)`,
  )
  const growSegment = db.prepare(
    `UPDATE journal_segments SET end_seq = ?, event_count = event_count + 1, bytes = bytes + ?
     WHERE thread_id = ? AND agent_id = ? AND segment_id = ?`,
  )
  const sealSegment = db.prepare(
    `UPDATE journal_segments SET state = 'sealed', checksum = ?, sealed_at = ?
     WHERE thread_id = ? AND agent_id = ? AND segment_id = ?`,
  )
  const corruptSegment = db.prepare(
    `UPDATE journal_segments SET state = 'corrupt' WHERE thread_id = ? AND agent_id = ? AND segment_id = ?`,
  )
  /** 校验通过的段回到它本来的状态：有过校验和的就是封段，没有的还是开段 */
  const restoreSegment = db.prepare(
    `UPDATE journal_segments SET state = CASE WHEN checksum IS NULL THEN 'open' ELSE 'sealed' END
     WHERE thread_id = ? AND agent_id = ? AND segment_id = ?`,
  )
  const segments = db.prepare<SegmentRow>(
    `SELECT segment_id, start_seq, end_seq, event_count, bytes, checksum, state
     FROM journal_segments WHERE thread_id = ? AND agent_id = ? ORDER BY segment_id ASC`,
  )
  /*
   * 字节数与写入侧同一口径：`growSegment` 记的是 `Buffer.byteLength`，而 `LENGTH(payload)` 数的是**字符**。
   * 中文 / emoji 一出现两者就永远对不上，整条已封段会被判成 corrupt（实测一个开发库 93 段里 71 段由此误标）。
   */
  const segmentStats = db.prepare<EventStats>(
    `SELECT COUNT(*) AS count, MIN(seq) AS start, MAX(seq) AS end,
            COALESCE(SUM(LENGTH(CAST(payload AS BLOB))), 0) AS bytes
     FROM journal_events WHERE thread_id = ? AND agent_id = ? AND segment_id = ?`,
  )
  const segmentPayloads = db.prepare<{ seq: number; payload: string }>(
    `SELECT seq, payload FROM journal_events
     WHERE thread_id = ? AND agent_id = ? AND segment_id = ? ORDER BY seq ASC`,
  )
  /** 同一个 item 是不是已经有落库的调用记录（折叠的判据） */
  const hasSnapshot = db.prepare<{ one: number }>(
    `SELECT 1 AS one FROM journal_events
     WHERE thread_id = ? AND agent_id = ? AND type = 'item.started' AND item_id = ? LIMIT 1`,
  )

  // ── 存量压缩用的语句（只在版本升级后的那一次启动里跑）──────────────────────
  const compactionVersion = db.prepare<{ value: string }>(
    "SELECT value FROM journal_meta WHERE key = 'compaction_version'",
  )
  const markCompaction = db.prepare(
    `INSERT INTO journal_meta (key, value) VALUES ('compaction_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
  const backfillItemIds = db.prepare(
    `UPDATE journal_events SET item_id = json_extract(payload, '$.itemId')
     WHERE item_id IS NULL AND type IN ('item.started', 'item.completed', 'item.failed')`,
  )
  /**
   * 一个线程里所有落过库的 item.started 行（压缩时要逐条看帧，决定留哪一条当调用记录）。
   * 只在存量压缩那一次启动里跑，之后不会再碰。
   */
  const startedRows = db.prepare<{ seq: number; item_id: string | null; payload: string }>(
    `SELECT seq, item_id, payload FROM journal_events
     WHERE thread_id = ? AND agent_id = ? AND type = 'item.started' AND item_id IS NOT NULL
     ORDER BY seq ASC`,
  )
  /**
   * 压缩要看的行：**所有** item.started（要保证运行中快照一张输出都不留，不分大小）＋ 超过门限的其他帧
   * （只有它们值得外置）。
   */
  const compactRows = db.prepare<HeavyRow>(
    `SELECT seq, type, LENGTH(CAST(payload AS BLOB)) AS bytes, payload FROM journal_events
     WHERE thread_id = ? AND agent_id = ? AND seq >= ? AND seq < ?
       AND (type = 'item.started' OR LENGTH(CAST(payload AS BLOB)) > ?)`,
  )
  const updatePayload = db.prepare(
    'UPDATE journal_events SET payload = ? WHERE thread_id = ? AND agent_id = ? AND seq = ?',
  )
  const rewriteSegment = db.prepare(
    `UPDATE journal_segments SET bytes = ?, event_count = ?, start_seq = ?, end_seq = ?, checksum = ?, state = ?
     WHERE thread_id = ? AND agent_id = ? AND segment_id = ?`,
  )

  const latestSeq = (threadId: string, agentId: string): number => latest.get(threadId, agentId)?.seq ?? 0

  const checksumOf = (threadId: string, agentId: string, segmentId: number): string => {
    const hash = createHash('sha256')
    for (const row of segmentPayloads.all(threadId, agentId, segmentId)) {
      hash.update(`${row.seq}\0${row.payload}\n`)
    }
    return hash.digest('hex')
  }

  /**
   * 读回来之前把外置的帧装回去。blob 不在盘上是真事故（备份没带上、盘被动过）：
   * 降级成一条「载荷丢失」的错误帧并记 warn —— 抛出去会把整页冷读变成失败。
   */
  const hydrate = (payload: string): AgentEvent => {
    const parsed = JSON.parse(payload) as AgentEvent
    if (!isFrameEvent(parsed)) return parsed
    const frame = (parsed as { readonly frame?: TranscriptFrame }).frame
    if (frame === undefined || frame === null) return parsed
    const ref = frame as unknown as Partial<StoredFrameRef>
    if (typeof ref.$journalBlob !== 'string') return parsed
    const text = store?.get(ref.$journalBlob) ?? null
    if (text !== null) {
      try {
        return { ...parsed, frame: JSON.parse(text) as TranscriptFrame }
      } catch (error) {
        logger.error('journal blob unreadable', { event: 'journal.blob.unreadable', hash: ref.$journalBlob, error })
      }
    }
    const lost: ToolFrame = {
      kind: 'tool',
      frameId: frame.frameId,
      toolCallId: ref.toolCallId ?? frame.frameId,
      name: ref.name ?? 'unknown',
      state: 'error',
      error: '事件载荷已丢失（journal blob 不在）',
    }
    return { ...parsed, frame: lost }
  }

  /** 超过门限的工具帧外置；返回行里该存的载荷（不外置就是原样） */
  const spillIfHeavy = (event: FrameEvent, frame: ToolFrame): string | null => {
    if (store === null) return null
    const inline = JSON.stringify(event)
    if (Buffer.byteLength(inline) <= blobThreshold) return null
    const frameJson = JSON.stringify(frame)
    const put = store.put(frameJson)
    if (put === null) return null
    const ref: StoredFrameRef = {
      $journalBlob: put.hash,
      $journalBytes: put.bytes,
      $journalPreview: frameJson.slice(0, PREVIEW_CHARS),
      kind: frame.kind,
      frameId: frame.frameId,
      toolCallId: frame.toolCallId,
      name: frame.name,
      state: frame.state,
    }
    return JSON.stringify({ ...event, frame: ref })
  }

  /** 一次 append 的段游标：段号、已写条数、已写字节；满了就封段 */
  const openCursor = (threadId: string, agentId: string): AppendCursor => {
    const opened = openSegment.get(threadId, agentId) ?? undefined
    return {
      seq: latestSeq(threadId, agentId),
      segment: opened,
      count: opened?.event_count ?? 0,
      bytes: opened?.bytes ?? 0,
    }
  }

  const sealIfFull = (threadId: string, agentId: string, cursor: AppendCursor): void => {
    if (cursor.segment === undefined) return
    if (cursor.count < maxEvents && cursor.bytes < maxBytes) return
    sealSegment.run(
      checksumOf(threadId, agentId, cursor.segment.segment_id),
      Date.now(),
      threadId,
      agentId,
      cursor.segment.segment_id,
    )
    cursor.segment = undefined
    cursor.count = 0
    cursor.bytes = 0
  }

  /** 落库的那一版：运行中工具只留调用记录，不带输出 */
  const recordedEvent = (event: AgentEvent & { readonly durability: 'committed' }): AgentEvent => {
    const frame = toolFrameOf(event)
    return frame === undefined || event.type !== 'item.started' || frame.state !== 'running'
      ? event
      : { ...event, frame: callRecordOf(frame) }
  }

  /** 真正落库的一条：签发 seq、写行、推进段游标，段满顺手封口 */
  const stampCommitted = (
    threadId: string,
    agentId: string,
    cursor: AppendCursor,
    event: AgentEvent & { readonly durability: 'committed' },
  ): AgentEvent => {
    cursor.seq += 1
    const next = { ...recordedEvent(event), threadId, agentId, seq: cursor.seq }
    cursor.segment ??= openSegmentFor(threadId, agentId, cursor.seq)
    cursor.bytes += writeCommitted(threadId, agentId, next, cursor.segment.segment_id)
    cursor.count += 1
    sealIfFull(threadId, agentId, cursor)
    return next
  }

  /**
   * 只送不存的两类运行中快照：
   *
   * 1. 参数还在流的预览（`inputPending`）—— 它连入参都不完整；
   * 2. 同一个 item 已经有**调用记录**的后续更新 —— 那是一份份带累积输出的整格快照，落库只会让载荷按
   *    更新次数平方增长（实测一个 bash 调用 3.5 分钟写 4,088 条、77 MB）。输出是实时画面的中间帧，
   *    终态由 `item.completed` 记录。
   *
   * 两者都不占 seq：编号只发给真正落库的事件，`integrity` 的连续性照样成立。
   */
  const skipSnapshot = (threadId: string, agentId: string, event: AgentEvent): boolean => {
    if (isInputPreview(event)) return true
    return (
      isRunningToolSnapshot(event) &&
      event.itemId !== undefined &&
      hasSnapshot.get(threadId, agentId, event.itemId) !== null
    )
  }

  const appendAndStamp = (threadId: string, agentId: string, events: readonly AgentEvent[]): readonly AgentEvent[] => {
    const committed = events.filter((event) => event.durability === 'committed')
    if (committed.length === 0) return events.map((event) => ({ ...event, threadId, agentId }))
    return db.transaction(() => {
      const cursor = openCursor(threadId, agentId)
      const stamped: AgentEvent[] = []
      for (const event of events) {
        if (event.durability !== 'committed' || skipSnapshot(threadId, agentId, event)) {
          stamped.push({ ...event, threadId, agentId })
          continue
        }
        stamped.push(stampCommitted(threadId, agentId, cursor, event))
      }
      return stamped
    })
  }

  function writeCommitted(
    threadId: string,
    agentId: string,
    event: AgentEvent & { readonly seq: number },
    segmentId: number,
  ): number {
    const frame = toolFrameOf(event)
    const payload =
      (isFrameEvent(event) && frame !== undefined ? spillIfHeavy(event, frame) : null) ?? JSON.stringify(event)
    insert.run(
      threadId,
      agentId,
      event.seq,
      event.type,
      event.durability,
      event.at,
      payload,
      event.ompRef === undefined ? null : JSON.stringify(event.ompRef),
      segmentId,
      event.itemId ?? null,
    )
    const bytes = Buffer.byteLength(payload)
    growSegment.run(event.seq, bytes, threadId, agentId, segmentId)
    return bytes
  }

  function openSegmentFor(threadId: string, agentId: string, startSeq: number): SegmentRow {
    const id = (nextSegmentId.get(threadId, agentId)?.id ?? 0) + 1
    createSegment.run(threadId, agentId, id, startSeq, startSeq, Date.now())
    return {
      segment_id: id,
      start_seq: startSeq,
      end_seq: startSeq,
      event_count: 0,
      bytes: 0,
      checksum: null,
      state: 'open',
    }
  }

  const segmentIssue = (
    threadId: string,
    agentId: string,
    segment: SegmentRow,
    stats: EventStats,
  ): string | undefined => {
    if (stats.count === 0) return '分段没有事件'
    if (stats.start !== segment.start_seq) return '起始序号不符'
    if (segment.end_seq !== null && stats.end !== segment.end_seq) return '结束序号不符'
    if (stats.count !== segment.event_count) return '事件数不符'
    if (stats.bytes !== segment.bytes) return '字节数不符'
    /* 记过校验和的段（封过段）永远要能对上：被标成 corrupt 的段也走这一条，否则它会「自愈」成 sealed */
    if (segment.checksum !== null && checksumOf(threadId, agentId, segment.segment_id) !== segment.checksum) {
      return '校验和不符'
    }
    return undefined
  }

  const inspectSegment = (threadId: string, agentId: string, segment: SegmentRow): JournalSegment => {
    const stats = segmentStats.get(threadId, agentId, segment.segment_id) ?? {
      count: 0,
      start: null,
      end: null,
      bytes: 0,
    }
    const issue = segmentIssue(threadId, agentId, segment, stats)
    let state = segment.state
    if (issue === undefined) {
      /* 以前被误判成 corrupt 的段（字节口径不一致）在这里恢复；真坏段仍然过不了上面的校验 */
      if (state === 'corrupt') {
        restoreSegment.run(threadId, agentId, segment.segment_id)
        state = segment.checksum === null ? 'open' : 'sealed'
      }
    } else if (state !== 'corrupt') {
      corruptSegment.run(threadId, agentId, segment.segment_id)
      state = 'corrupt'
    }
    return {
      id: segment.segment_id,
      state,
      startSeq: segment.start_seq,
      endSeq: segment.end_seq,
      events: segment.event_count,
      bytes: segment.bytes,
      ...(issue === undefined ? {} : { issue }),
    }
  }

  const integrity = (threadId: string, agentId: string): JournalIntegrity => {
    const seqs = db
      .prepare<{ seq: number }>('SELECT seq FROM journal_events WHERE thread_id = ? AND agent_id = ? ORDER BY seq ASC')
      .all(threadId, agentId)
      .map((row) => row.seq)
    const present = new Set(seqs)
    const gaps: number[] = []
    const max = seqs.at(-1) ?? 0
    for (let seq = 1; seq <= max; seq += 1) if (!present.has(seq)) gaps.push(seq)
    const report = segments.all(threadId, agentId).map((segment) => inspectSegment(threadId, agentId, segment))
    return {
      ok: gaps.length === 0 && report.every((segment) => segment.state !== 'corrupt'),
      gaps,
      segments: report,
      corruptSegments: report.filter((segment) => segment.state === 'corrupt').map((segment) => segment.id),
    }
  }

  /** 改写过载荷的段：字节数、事件数与校验和全部按现状重算，状态回到 open / sealed */
  const recomputeSegments = (threadId: string, agentId: string): void => {
    for (const segment of segments.all(threadId, agentId)) {
      const stats = segmentStats.get(threadId, agentId, segment.segment_id) ?? {
        count: 0,
        start: null,
        end: null,
        bytes: 0,
      }
      const checksum = segment.checksum === null ? null : checksumOf(threadId, agentId, segment.segment_id)
      rewriteSegment.run(
        stats.bytes,
        stats.count,
        stats.start ?? segment.start_seq,
        stats.end ?? segment.start_seq,
        checksum,
        checksum === null ? 'open' : 'sealed',
        threadId,
        agentId,
        segment.segment_id,
      )
    }
  }

  /**
   * 每个 item 只留一条**调用记录**：最后一个「非 inputPending 且带入参」的行；没有这样的行就退到最后一个
   * 非 pending 的，再退到最后一个。其余同 item 的运行中快照全部折成身份帧。
   */
  const carrierOf = (threadId: string, agentId: string): Map<string, number> => {
    const carriers = new Map<string, { seq: number; rank: number }>()
    for (const row of startedRows.all(threadId, agentId)) {
      if (row.item_id === null) continue
      const rank = carrierRankOf(row.payload)
      if (rank === null) continue
      const held = carriers.get(row.item_id)
      /* 同一档里取靠后的那一行 */
      if (held === undefined || rank >= held.rank) carriers.set(row.item_id, { seq: row.seq, rank })
    }
    return new Map([...carriers].map(([itemId, carried]) => [itemId, carried.seq]))
  }

  /** 运行中快照该写成什么样：调用记录那一条留入参与意图，其余只留身份 */
  const compactedFrame = (
    row: HeavyRow,
    event: FrameEvent,
    source: ToolFrame,
    carriers: ReadonlyMap<string, number>,
  ): ToolFrame | undefined => {
    if (row.type !== 'item.started' || source.state !== 'running') return undefined
    const carrier = event.itemId === undefined ? undefined : carriers.get(event.itemId)
    return carrier === undefined || carrier === row.seq ? callRecordOf(source) : identityFrameOf(source)
  }

  /** 帧事件该改成什么：运行中折成调用记录 / 身份帧，终态帧按体积外置；不需要动就不返回 */
  const trimOrSpill = (
    row: HeavyRow,
    event: FrameEvent,
    carriers: ReadonlyMap<string, number>,
  ): { readonly payload: string; readonly kind: 'trim' | 'spill' } | undefined => {
    const source = toolFrameOf(event)
    if (source === undefined) return undefined
    const compacted = compactedFrame(row, event, source, carriers)
    if (compacted !== undefined) {
      const payload = JSON.stringify({ ...event, frame: compacted })
      return payload === row.payload ? undefined : { payload, kind: 'trim' }
    }
    const spilled = spillIfHeavy(event, source)
    return spilled === null ? undefined : { payload: spilled, kind: 'spill' }
  }

  /** 一条重载荷的处置；不是帧事件、或载荷坏了就不动 */
  const compactRow = (
    row: HeavyRow,
    carriers: ReadonlyMap<string, number>,
  ): { readonly payload: string; readonly kind: 'trim' | 'spill' } | undefined => {
    if (row.type !== 'item.started' && row.type !== 'item.completed' && row.type !== 'item.failed') return undefined
    const event = parseFrameEvent(row.payload)
    return event === undefined ? undefined : trimOrSpill(row, event, carriers)
  }

  /** 一段序号窗口里的重载荷：能折就折、能外置就外置，返回改了几条 */
  const compactChunk = (
    threadId: string,
    agentId: string,
    from: number,
    carriers: ReadonlyMap<string, number>,
    tally: CompactionTally,
  ): number => {
    let changed = 0
    for (const row of compactRows.all(threadId, agentId, from, from + COMPACT_CHUNK, TRIM_FLOOR_BYTES)) {
      const rewritten = compactRow(row, carriers)
      if (rewritten === undefined) continue
      /* 只要改写过就必须重算分段账本（校验和按现状算），与省了多少字节无关 */
      updatePayload.run(rewritten.payload, threadId, agentId, row.seq)
      changed += 1
      if (rewritten.kind === 'trim') tally.trimmed += 1
      else tally.spilled += 1
      const saved = row.bytes - Buffer.byteLength(rewritten.payload)
      if (saved > 0) tally.freed += saved
    }
    return changed
  }

  const compactPair = (threadId: string, agentId: string, tally: CompactionTally): number =>
    db.transaction(() => {
      const max = latestSeq(threadId, agentId)
      if (max === 0) return 0
      const carriers = carrierOf(threadId, agentId)
      let changed = 0
      for (let from = 1; from <= max; from += COMPACT_CHUNK) {
        changed += compactChunk(threadId, agentId, from, carriers, tally)
      }
      if (changed > 0) recomputeSegments(threadId, agentId)
      return changed
    })

  const compactionApplied = (): boolean => Number(compactionVersion.get()?.value ?? 0) >= COMPACTION_VERSION

  const pauseLoop = (): Promise<void> =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })

  const compactThreads = async (tally: CompactionTally): Promise<void> => {
    const pairs = db
      .prepare<{ thread_id: string; agent_id: string }>('SELECT DISTINCT thread_id, agent_id FROM journal_events')
      .all()
    for (const pair of pairs) {
      compactPair(pair.thread_id, pair.agent_id, tally)
      /* 一个线程一个事务；让出一次事件循环，冷读请求不至于被压缩整段挡住 */
      await pauseLoop()
    }
  }

  const compact = async (): Promise<JournalCompaction> => {
    const tally: CompactionTally = { trimmed: 0, spilled: 0, freed: 0 }
    if (compactionApplied()) return tally
    backfillItemIds.run()
    await compactThreads(tally)
    markCompaction.run(String(COMPACTION_VERSION))
    return tally
  }

  /** 行里引用过的 blob hash（压缩、删线程之后孤儿就靠它认） */
  const referencedHashes = (): Set<string> => {
    const referenced = new Set<string>()
    const rows = db
      .prepare<{ payload: string }>(`SELECT payload FROM journal_events WHERE instr(payload, '"$journalBlob"') > 0`)
      .all()
    for (const row of rows) {
      for (const matched of row.payload.matchAll(BLOB_REF_IN_PAYLOAD)) {
        if (matched[1] !== undefined) referenced.add(matched[1])
      }
    }
    return referenced
  }

  const sweepBlobs = (): { deleted: number; bytes: number } =>
    store === null ? { deleted: 0, bytes: 0 } : store.sweep(referencedHashes())

  return {
    append(threadId, agentId, events) {
      const committed = events.filter((event) => event.durability === 'committed')
      if (committed.length === 0) return latestSeq(threadId, agentId)
      return appendAndStamp(threadId, agentId, events).reduce(
        (last, event) => (event.durability === 'committed' ? (event.seq ?? last) : last),
        latestSeq(threadId, agentId),
      )
    },

    appendAndStamp,

    read(threadId, agentId, afterSeq, limit = 500) {
      return read.all(threadId, agentId, afterSeq, limit).map((row) => hydrate(row.payload))
    },

    readTyped(threadId, agentId, types, limit = 5_000) {
      if (types.length === 0) return []
      const placeholders = types.map(() => '?').join(', ')
      const rows = db
        .prepare<EventRow>(
          `SELECT payload FROM journal_events
           WHERE thread_id = ? AND agent_id = ? AND type IN (${placeholders})
           ORDER BY seq ASC LIMIT ?`,
        )
        .all(threadId, agentId, ...types, limit)
      return rows.map((row) => hydrate(row.payload))
    },

    query(types, options = {}) {
      if (types.length === 0) return []
      const typePlaceholders = types.map(() => '?').join(', ')
      const where = [`type IN (${typePlaceholders})`]
      /* json_extract 对布尔返回 0 / 1：布尔条件按整数绑定，否则 SQLite 根本不认这个绑定值 */
      const params: (string | number)[] = [...types]
      if (options.threadId !== undefined) {
        where.push('thread_id = ?')
        params.push(options.threadId)
      }
      if (options.agentId !== undefined) {
        where.push('agent_id = ?')
        params.push(options.agentId)
      }
      for (const [field, value] of Object.entries(options.fields ?? {})) {
        /* 字段名只来自调用方的固定清单（不是用户输入），值一律走占位符 */
        where.push('json_extract(payload, ?) = ?')
        params.push(`$."${field}"`, typeof value === 'boolean' ? Number(value) : value)
      }
      params.push(options.limit ?? 500)
      const rows = db
        .prepare<QueryRow>(
          `SELECT thread_id, payload FROM journal_events
           WHERE ${where.join(' AND ')}
           ORDER BY thread_id ASC, seq ASC LIMIT ?`,
        )
        .all(...params)
      return rows.map((row) => ({
        threadId: row.thread_id,
        event: hydrate(row.payload),
      }))
    },

    latestSeq,
    integrity,
    compact,
    sweepBlobs,

    clear(threadId) {
      return db.transaction(() => {
        const changes = clearEvents.run(threadId).changes
        clearSegments.run(threadId)
        return changes
      })
    },
  }
}

export const journalMigrations = [
  {
    version: 1,
    name: 'init',
    sql: `CREATE TABLE journal_events (
  thread_id  TEXT NOT NULL,
  agent_id   TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  type       TEXT NOT NULL,
  durability TEXT NOT NULL CHECK (durability = 'committed'),
  at         TEXT NOT NULL,
  payload    TEXT NOT NULL,
  omp_ref    TEXT,
  PRIMARY KEY (thread_id, agent_id, seq)
);
CREATE INDEX journal_events_thread ON journal_events (thread_id, agent_id, seq);`,
  },
  {
    version: 2,
    name: 'segments',
    sql: `ALTER TABLE journal_events ADD COLUMN segment_id INTEGER;
CREATE TABLE journal_segments (
  thread_id  TEXT NOT NULL,
  agent_id   TEXT NOT NULL,
  segment_id INTEGER NOT NULL,
  start_seq  INTEGER NOT NULL,
  end_seq    INTEGER,
  event_count INTEGER NOT NULL,
  bytes      INTEGER NOT NULL,
  checksum   TEXT,
  state      TEXT NOT NULL CHECK (state IN ('open', 'sealed', 'corrupt')),
  created_at INTEGER NOT NULL,
  sealed_at  INTEGER,
  PRIMARY KEY (thread_id, agent_id, segment_id)
);
CREATE INDEX journal_events_segment ON journal_events (thread_id, agent_id, segment_id, seq);`,
  },
  {
    /* 折叠运行中工具的快照要靠 item_id 找「同一格已经写过没有」；journal_meta 记压缩规则版本 */
    version: 3,
    name: 'item-snapshots',
    sql: `ALTER TABLE journal_events ADD COLUMN item_id TEXT;
CREATE INDEX journal_events_item ON journal_events (thread_id, agent_id, type, item_id);
CREATE TABLE journal_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);`,
  },
] as const

export default defineCoreModule({
  id: 'journal',
  migrations: journalMigrations,
  setup(ctx) {
    const repository = createJournalRepository(ctx.db, {
      blobsDir: ctx.layout.journalBlobsDir,
      logger: ctx.logger,
    })
    ctx.services.provide(JournalServiceToken, repository)
    /*
     * 存量压缩与 blob 清扫只在启动后跑一次：前者按版本号只跑一遍（幂等），后者顺手把压缩、删线程留下的
     * 孤儿 blob 收掉。只读打开（库太新 / 迁移失败）时一条都不许写。
     */
    ctx.lifecycle.onReady(async () => {
      if (ctx.runtime.dataMode.mode === 'readOnly') return
      const compaction = await repository.compact()
      if (compaction.trimmed > 0 || compaction.spilled > 0) {
        ctx.logger.info('journal compacted', { event: 'journal.compacted', ...compaction, status: 'completed' })
      }
      const swept = repository.sweepBlobs()
      if (swept.deleted > 0) {
        ctx.logger.info('journal blobs swept', { event: 'journal.blobs.swept', ...swept, status: 'completed' })
      }
    })
  },
})
