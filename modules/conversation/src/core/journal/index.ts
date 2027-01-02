import { type CoreModule, defineCoreModule } from '@poietica/core-kernel'
import { type Logger, noopLogger } from '@poietica/foundation'
import type { AgentEvent, TranscriptFrame } from '@poietica/runtime/model'
import type { ModuleDatabase } from '@poietica/storage/sqlite'
import {
  type JournalIntegrity,
  type JournalSegment,
  type JournalService,
  JournalServiceToken,
} from '../../services/journal'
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

interface AppendCursor {
  seq: number
  segment: SegmentRow | undefined
  count: number
  bytes: number
}

interface StoredFrameRef extends JournalBlobRef {
  readonly kind: string
  readonly frameId: string
  readonly toolCallId?: string
  readonly name?: string
  readonly state?: string
}

const DEFAULT_MAX_EVENTS = 1_000
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024
const DEFAULT_BLOB_THRESHOLD = 64 * 1024
const PREVIEW_CHARS = 160
const BLOB_REF_IN_PAYLOAD = /"\$journalBlob":"([0-9a-f]{64})"/g

type FrameEvent = Extract<AgentEvent, { type: 'item.started' | 'item.completed' | 'item.failed' }>
type ToolFrame = Extract<TranscriptFrame, { kind: 'tool' }>

const isFrameEvent = (event: AgentEvent): event is FrameEvent =>
  event.type === 'item.started' || event.type === 'item.completed' || event.type === 'item.failed'

const frameOf = (event: AgentEvent): TranscriptFrame | undefined => {
  if (!isFrameEvent(event)) return undefined
  const frame = (event as { readonly frame?: unknown }).frame
  return frame !== null && typeof frame === 'object' ? event.frame : undefined
}

const toolFrameOf = (event: AgentEvent): ToolFrame | undefined => {
  const frame = frameOf(event)
  return frame !== undefined && frame.kind === 'tool' ? frame : undefined
}

const callRecordOf = (frame: ToolFrame): ToolFrame => {
  const { output: _output, progress: _progress, error: _error, inputPending: _inputPending, ...kept } = frame
  return { ...kept, state: 'running' }
}

const isRunningToolSnapshot = (event: AgentEvent): boolean => {
  const frame = toolFrameOf(event)
  return frame !== undefined && frame.state === 'running'
}

const isInputPreview = (event: AgentEvent): boolean => {
  const frame = toolFrameOf(event)
  return frame !== undefined && frame.state === 'running' && frame.inputPending === true
}

export interface CreateJournalOptions {
  readonly maxEvents?: number
  readonly maxBytes?: number
  readonly blobsDir?: string
  readonly blobThreshold?: number
  readonly logger?: Logger
}

export interface JournalRepository extends JournalService {
  sweepBlobs(): { readonly deleted: number; readonly bytes: number }
}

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
    'SELECT payload FROM journal_events WHERE thread_id = ? AND agent_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?',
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
  const restoreSegment = db.prepare(
    `UPDATE journal_segments SET state = CASE WHEN checksum IS NULL THEN 'open' ELSE 'sealed' END
     WHERE thread_id = ? AND agent_id = ? AND segment_id = ?`,
  )
  const segments = db.prepare<SegmentRow>(
    `SELECT segment_id, start_seq, end_seq, event_count, bytes, checksum, state
     FROM journal_segments WHERE thread_id = ? AND agent_id = ? ORDER BY segment_id ASC`,
  )
  const segmentStats = db.prepare<EventStats>(
    `SELECT COUNT(*) AS count, MIN(seq) AS start, MAX(seq) AS end,
            COALESCE(SUM(LENGTH(CAST(payload AS BLOB))), 0) AS bytes
     FROM journal_events WHERE thread_id = ? AND agent_id = ? AND segment_id = ?`,
  )
  const segmentPayloads = db.prepare<{ seq: number; payload: string }>(
    `SELECT seq, payload FROM journal_events
     WHERE thread_id = ? AND agent_id = ? AND segment_id = ? ORDER BY seq ASC`,
  )
  const hasSnapshot = db.prepare<{ one: number }>(
    `SELECT 1 AS one FROM journal_events
     WHERE thread_id = ? AND agent_id = ? AND type = 'item.started' AND item_id = ? LIMIT 1`,
  )
  const snapshotKeys = new Set<string>()

  const latestSeq = (threadId: string, agentId: string): number => latest.get(threadId, agentId)?.seq ?? 0

  const checksumOf = (threadId: string, agentId: string, segmentId: number): string => {
    const hash = new Bun.CryptoHasher('sha256')
    for (const row of segmentPayloads.all(threadId, agentId, segmentId)) {
      hash.update(`${row.seq}\0${row.payload}\n`)
    }
    return hash.digest('hex')
  }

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

  const serializeFrameEvent = (
    event: FrameEvent,
    frame: ToolFrame,
  ): { readonly payload: string; readonly bytes: number; readonly spilled: boolean } => {
    const inline = JSON.stringify(event)
    const inlineBytes = Buffer.byteLength(inline)
    if (store === null || inlineBytes <= blobThreshold) {
      return { payload: inline, bytes: inlineBytes, spilled: false }
    }
    const frameJson = JSON.stringify(frame)
    const put = store.put(frameJson)
    if (put === null) return { payload: inline, bytes: inlineBytes, spilled: false }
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
    const payload = JSON.stringify({ ...event, frame: ref })
    return { payload, bytes: Buffer.byteLength(payload), spilled: true }
  }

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

  const recordedEvent = (event: AgentEvent & { readonly durability: 'committed' }): AgentEvent => {
    const frame = toolFrameOf(event)
    return frame === undefined || event.type !== 'item.started' || frame.state !== 'running'
      ? event
      : { ...event, frame: callRecordOf(frame) }
  }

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

  const skipSnapshot = (threadId: string, agentId: string, event: AgentEvent): boolean => {
    if (isInputPreview(event)) return true
    if (!isRunningToolSnapshot(event) || event.itemId === undefined) return false
    const key = snapshotKeyOf(threadId, agentId, event.itemId)
    if (snapshotKeys.has(key)) return true
    if (hasSnapshot.get(threadId, agentId, event.itemId) === null) return false
    snapshotKeys.add(key)
    return true
  }

  const appendAndStamp = (threadId: string, agentId: string, events: readonly AgentEvent[]): readonly AgentEvent[] => {
    if (!events.some((event) => event.durability === 'committed')) {
      return events.map((event) => ({ ...event, threadId, agentId }))
    }
    if (!events.some((event) => event.durability === 'committed' && !skipSnapshot(threadId, agentId, event))) {
      return events.map((event) => ({ ...event, threadId, agentId }))
    }
    const stamped = db.transaction(() => {
      let cursor: AppendCursor | undefined
      const output: AgentEvent[] = []
      for (const event of events) {
        if (event.durability !== 'committed' || skipSnapshot(threadId, agentId, event)) {
          output.push({ ...event, threadId, agentId })
          continue
        }
        cursor ??= openCursor(threadId, agentId)
        output.push(stampCommitted(threadId, agentId, cursor, event))
      }
      return output
    })
    for (const event of stamped) {
      if (event.seq !== undefined && event.type === 'item.started' && event.itemId !== undefined) {
        snapshotKeys.add(snapshotKeyOf(threadId, agentId, event.itemId))
      }
    }
    return stamped
  }

  function writeCommitted(
    threadId: string,
    agentId: string,
    event: AgentEvent & { readonly seq: number },
    segmentId: number,
  ): number {
    const frame = toolFrameOf(event)
    const encoded = isFrameEvent(event) && frame !== undefined ? serializeFrameEvent(event, frame) : undefined
    const payload = encoded === undefined ? JSON.stringify(event) : encoded.payload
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
    const bytes = encoded === undefined ? Buffer.byteLength(payload) : encoded.bytes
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
    sweepBlobs,

    clear(threadId) {
      return db.transaction(() => {
        const changes = clearEvents.run(threadId).changes
        clearSegments.run(threadId)
        const prefix = `${threadId}\u0000`
        for (const key of snapshotKeys) if (key.startsWith(prefix)) snapshotKeys.delete(key)
        return changes
      })
    },
  }
}

function snapshotKeyOf(threadId: string, agentId: string, itemId: string): string {
  return `${threadId}\u0000${agentId}\u0000${itemId}`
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
  segment_id INTEGER,
  item_id    TEXT,
  PRIMARY KEY (thread_id, agent_id, seq)
);
CREATE INDEX journal_events_thread ON journal_events (thread_id, agent_id, seq);
CREATE INDEX journal_events_segment ON journal_events (thread_id, agent_id, segment_id, seq);
CREATE INDEX journal_events_item ON journal_events (thread_id, agent_id, type, item_id);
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
);`,
  },
] as const

const journalCoreModule: CoreModule = defineCoreModule({
  id: 'journal',
  migrations: journalMigrations,
  setup(ctx) {
    const repository = createJournalRepository(ctx.db, {
      blobsDir: ctx.layout.journalBlobsDir,
      logger: ctx.logger,
    })
    ctx.services.provide(JournalServiceToken, repository)
    ctx.lifecycle.onReady(() => {
      if (ctx.runtime.dataMode.mode === 'readOnly') return
      const swept = repository.sweepBlobs()
      if (swept.deleted > 0) {
        ctx.logger.info('journal blobs swept', { event: 'journal.blobs.swept', ...swept, status: 'completed' })
      }
    })
  },
})

export default journalCoreModule
