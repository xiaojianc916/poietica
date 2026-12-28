import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AgentEvent } from '@poietica/agent-model'
import { createCheckpointService } from '@poietica/feature-checkpoints/core'
import type { CheckpointService } from '@poietica/feature-checkpoints/core-api'
import { createTestLogger, waitFor } from '@poietica/test-kit'
import { createCheckpointScheduler } from '../checkpoint-scheduler'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function harness() {
  const ws = await mkdtemp(path.join(tmpdir(), 'conv-checkpoint-ws-'))
  const cp = await mkdtemp(path.join(tmpdir(), 'conv-checkpoint-cp-'))
  roots.push(ws, cp)
  const checkpoints: CheckpointService = createCheckpointService({ dir: cp })
  const journaled: AgentEvent[] = []
  const turnChanges: { threadId: string; turn: number }[] = []
  const scheduler = createCheckpointScheduler({
    threads: {
      get: (threadId) =>
        threadId === 't1'
          ? { workspaceId: 'w1' }
          : threadId === 't2'
            ? { workspaceId: 'w1' }
            : threadId === 't3'
              ? { workspaceId: 'missing' }
              : null,
    },
    workspaces: { get: (workspaceId) => (workspaceId === 'w1' ? { path: ws } : null) },
    checkpoints,
    journal: {
      append: (_threadId, _agentId, events) => {
        journaled.push(...events)
        return events.length
      },
    },
    logger: createTestLogger(),
    emitTurnChanges: (p) => {
      turnChanges.push(p)
    },
  })
  return { ws, checkpoints, scheduler, journaled, turnChanges }
}

describe('检查点调度', () => {
  test('轮次开始打点、run.started 绑定、run.completed 打结束点并写 Journal', async () => {
    const h = await harness()
    const file = path.join(h.ws, 'a.txt')
    await writeFile(file, 'one\n')
    await h.scheduler.beginTurn({ threadId: 't1', clientTurnId: 'c1' })
    expect(h.journaled).toHaveLength(1)
    expect(h.journaled[0]).toMatchObject({ type: 'checkpoint.created', reason: 'turn_start' })

    h.scheduler.onRunStarted({ threadId: 't1', turnId: 't1', clientTurnId: 'c1' })
    await writeFile(file, 'two\n')
    h.scheduler.onRunCompleted({ threadId: 't1', turnId: 't1' })

    await waitFor(async () => (await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't1' })).length === 1)
    const spans = await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't1' })
    expect(spans[0]?.turn).toBe(1)
    expect(await h.checkpoints.readFile({ workspaceRoot: h.ws, checkpoint: spans[0]!.start.id, path: 'a.txt' })).toBe(
      'one\n',
    )
    expect(await h.checkpoints.readFile({ workspaceRoot: h.ws, checkpoint: spans[0]!.end.id, path: 'a.txt' })).toBe(
      'two\n',
    )
    await waitFor(() => h.journaled.some((event) => event.type === 'checkpoint.created' && event.reason === 'turn_end'))
    expect(
      h.journaled.find((event) => event.type === 'checkpoint.created' && event.reason === 'turn_end'),
    ).toMatchObject({
      turn: 1,
    })
    expect(h.turnChanges).toEqual([{ threadId: 't1', turn: 1 }])
  })

  test('排队续轮没有自己的开始点：沿用上一轮结束快照当起点', async () => {
    const h = await harness()
    const file = path.join(h.ws, 'a.txt')
    await writeFile(file, 'one\n')
    await h.scheduler.beginTurn({ threadId: 't1', clientTurnId: 'c1' })
    h.scheduler.onRunStarted({ threadId: 't1', turnId: 't1', clientTurnId: 'c1' })
    await writeFile(file, 'two\n')
    h.scheduler.onRunCompleted({ threadId: 't1', turnId: 't1' })
    await waitFor(async () => (await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't1' })).length === 1)

    h.scheduler.onRunStarted({ threadId: 't1', turnId: 't2' })
    await writeFile(file, 'three\n')
    h.scheduler.onRunCompleted({ threadId: 't1', turnId: 't2' })
    await waitFor(async () => (await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't1' })).length === 2)

    const spans = await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't1' })
    expect(spans[1]?.turn).toBe(2)
    expect(spans[1]?.start.id).toBe(spans[0]?.end.id ?? '')
    expect(await h.checkpoints.readFile({ workspaceRoot: h.ws, checkpoint: spans[1]!.end.id, path: 'a.txt' })).toBe(
      'three\n',
    )
  })

  test('取消等没有 run.completed 的轮在收尾时补打结束点；线程或工作区不在时是空操作', async () => {
    const h = await harness()
    const file = path.join(h.ws, 'a.txt')
    await writeFile(file, 'one\n')
    await h.scheduler.beginTurn({ threadId: 't1', clientTurnId: 'c1' })
    h.scheduler.onRunStarted({ threadId: 't1', turnId: 't1', clientTurnId: 'c1' })
    await writeFile(file, 'two\n')
    h.scheduler.atTurnSettled('t1')
    await waitFor(async () => (await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't1' })).length === 1)
    const spans = await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't1' })
    expect(await h.checkpoints.readFile({ workspaceRoot: h.ws, checkpoint: spans[0]!.end.id, path: 'a.txt' })).toBe(
      'two\n',
    )

    const before = h.journaled.length
    await h.scheduler.beginTurn({ threadId: 'gone', clientTurnId: 'x' })
    h.scheduler.onRunStarted({ threadId: 'gone', turnId: 't1' })
    h.scheduler.onRunCompleted({ threadId: 'gone', turnId: 't1' })
    h.scheduler.atTurnSettled('gone')
    await h.scheduler.beginTurn({ threadId: 't3', clientTurnId: 'y' })
    h.scheduler.onRunStarted({ threadId: 't3', turnId: 't1' })
    h.scheduler.onRunCompleted({ threadId: 't3', turnId: 't1' })
    h.scheduler.atTurnSettled('t3')
    expect(h.journaled).toHaveLength(before)
  })

  test('按线程分别记录，互不串点', async () => {
    const h = await harness()
    const file = path.join(h.ws, 'a.txt')
    await writeFile(file, 'one\n')
    await h.scheduler.beginTurn({ threadId: 't1', clientTurnId: 'c1' })
    h.scheduler.onRunStarted({ threadId: 't1', turnId: 't1', clientTurnId: 'c1' })
    await writeFile(file, 'two\n')
    h.scheduler.onRunCompleted({ threadId: 't1', turnId: 't1' })
    await waitFor(async () => (await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't1' })).length === 1)

    await h.scheduler.beginTurn({ threadId: 't2', clientTurnId: 'c2' })
    h.scheduler.onRunStarted({ threadId: 't2', turnId: 't1', clientTurnId: 'c2' })
    await writeFile(file, 'three\n')
    h.scheduler.onRunCompleted({ threadId: 't2', turnId: 't1' })
    await waitFor(async () => (await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't2' })).length === 1)

    expect(await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't1' })).toHaveLength(1)
    expect(await h.checkpoints.turnSpans({ workspaceRoot: h.ws, threadId: 't2' })).toHaveLength(1)
  })
})
