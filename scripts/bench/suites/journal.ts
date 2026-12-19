import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AgentEvent, CommittedAgentEvent } from '@poietica/agent-model'
import { createJournalRepository, journalMigrations } from '@poietica/feature-journal/core'
import { type ModuleDatabase, openDatabase, runMigrations } from '@poietica/storage-sqlite'
import type { BenchConfig, Scenario } from '../harness'

const AT = '2026-12-19T00:00:00.000Z'
const DELTA_TEXT = 'token '

function ephemeralDelta(offset: number): AgentEvent {
  return {
    type: 'item.delta',
    durability: 'ephemeral',
    schema: 1,
    at: AT,
    turnId: 't1',
    stepId: 't1.0',
    frameId: 'f1',
    channel: 'text',
    offset,
    text: DELTA_TEXT,
  }
}

function textCompleted(frameId: string, text: string): CommittedAgentEvent {
  return {
    type: 'item.completed',
    durability: 'committed',
    schema: 1,
    at: AT,
    turnId: 't1',
    stepId: 't1.0',
    itemId: frameId,
    frame: { kind: 'text', role: 'assistant', frameId, text },
  }
}

function toolSnapshot(frameId: string, output: string): CommittedAgentEvent {
  return {
    type: 'item.started',
    durability: 'committed',
    schema: 1,
    at: AT,
    turnId: 't1',
    stepId: 't1.0',
    itemId: frameId,
    frame: {
      kind: 'tool',
      frameId,
      toolCallId: frameId,
      name: 'bash',
      state: 'running',
      input: { command: 'bun run all' },
      output,
    },
  } as unknown as CommittedAgentEvent
}

interface JournalFixture {
  readonly service: ReturnType<typeof createJournalRepository>
  readonly moduleDb: ModuleDatabase
  dispose(): void
}

function openFixture(): JournalFixture {
  const dir = mkdtempSync(path.join(tmpdir(), 'poietica-bench-journal-'))
  const db = openDatabase(path.join(dir, 'poietica.db'))
  runMigrations(db, [{ moduleId: 'journal', migrations: journalMigrations }])
  const moduleDb = db.forModule('journal')
  const service = createJournalRepository(moduleDb, {
    blobsDir: path.join(dir, 'journal-blobs'),
  })
  return {
    service,
    moduleDb,
    dispose() {
      db.close()
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 })
    },
  }
}

function sampleOf(config: BenchConfig): number {
  return config.quick ? 3 : 6
}

export function journalScenarios(config: BenchConfig): Scenario[] {
  const samples = sampleOf(config)

  return [
    {
      suite: 'journal',
      id: 'append-ephemeral-deltas',
      title: '流式瞬态事件写路径',
      workload: '每批 16 条 item.delta，不落库',
      unit: '事件',
      iterations: config.quick ? 60 : 240,
      warmup: 1,
      samples,
      create() {
        const fixture = openFixture()
        let offset = 0
        return {
          run() {
            const batch: AgentEvent[] = []
            for (let index = 0; index < 16; index += 1) {
              batch.push(ephemeralDelta(offset))
              offset += DELTA_TEXT.length
            }
            const stamped = fixture.service.appendAndStamp('th1', 'main', batch)
            if (stamped.length !== batch.length) throw new Error('瞬态事件数量不符')
            return batch.length
          },
          dispose() {
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'journal',
      id: 'append-tool-snapshot-dedup',
      title: '运行中工具快照去重',
      workload: '每批 16 条同帧运行快照，只落首条',
      unit: '快照',
      iterations: config.quick ? 40 : 150,
      warmup: 1,
      samples,
      create() {
        const fixture = openFixture()
        return {
          run() {
            for (let index = 0; index < 16; index += 1) {
              fixture.service.appendAndStamp('th1', 'main', [toolSnapshot('tool.a', 'x'.repeat(index * 128))])
            }
            return 16
          },
          dispose() {
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'journal',
      id: 'append-committed-batch',
      title: '已提交事件批量落库',
      workload: '每批 8 条 item.completed 写入并封段',
      unit: '事件',
      iterations: config.quick ? 25 : 100,
      warmup: 1,
      samples,
      create() {
        const fixture = openFixture()
        let next = 0
        return {
          run() {
            const batch: CommittedAgentEvent[] = []
            for (let index = 0; index < 8; index += 1) {
              batch.push(textCompleted(`f${next}`, `第 ${next} 条已提交步骤`))
              next += 1
            }
            const stamped = fixture.service.appendAndStamp('th1', 'main', batch)
            if (stamped.length !== batch.length) throw new Error('已提交事件数量不符')
            return batch.length
          },
          dispose() {
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'journal',
      id: 'read-page-500',
      title: '读取 500 条历史事件',
      workload: '库内 1000 条已提交事件',
      unit: '次读取',
      iterations: config.quick ? 5 : 20,
      warmup: 1,
      samples,
      create() {
        const fixture = openFixture()
        for (let batch = 0; batch < 100; batch += 1) {
          const events: CommittedAgentEvent[] = []
          for (let index = 0; index < 10; index += 1) {
            const seq = batch * 10 + index
            events.push(textCompleted(`f${seq}`, `历史步骤 ${seq}`))
          }
          fixture.service.appendAndStamp('th1', 'main', events)
        }
        return {
          run() {
            const page = fixture.service.read('th1', 'main', 0, 500)
            if (page.length !== 500) throw new Error(`页读取数量不符：${page.length}`)
            return 1
          },
          dispose() {
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'journal',
      id: 'compact-heavy-frames',
      title: '压缩历史重工具帧',
      workload: '200 条运行快照，每条 32 KiB 输出',
      unit: '次压缩',
      iterations: 1,
      warmup: 0,
      samples: config.quick ? 2 : 4,
      create() {
        const fixture = openFixture()
        const output = 'o'.repeat(32 * 1024)
        const insert = fixture.moduleDb.prepare(
          `INSERT INTO journal_events (thread_id, agent_id, seq, type, durability, at, payload, omp_ref, segment_id, item_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)`,
        )
        for (let index = 0; index < 200; index += 1) {
          const frameId = `tool.${index}`
          const event = toolSnapshot(frameId, output)
          insert.run('th1', 'main', index + 1, 'item.started', 'committed', AT, JSON.stringify(event), frameId)
        }
        return {
          async run() {
            const compaction = await fixture.service.compact()
            if (compaction.trimmed <= 0) throw new Error(`压缩没有裁剪任何运行快照：${JSON.stringify(compaction)}`)
            return 1
          },
          dispose() {
            fixture.dispose()
          },
        }
      },
    },
  ]
}
