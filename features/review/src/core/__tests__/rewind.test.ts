import { describe, expect, test } from 'bun:test'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createCheckpointService } from '@poietica/feature-checkpoints/core'
import type { CheckpointService } from '@poietica/feature-checkpoints/core-api'
import type { AppError } from '@poietica/foundation'
import { openDatabase, runMigrations } from '@poietica/storage-sqlite'
import { createTestLogger, tempDir, waitFor } from '@poietica/test-kit'
import { migrations } from '../migrations'
import { createTurnRewind, type TurnRewind } from '../rewind'
import { createRevertedTurnsRepository, type RevertedTurnsRepository } from '../rewind-repository'

interface Bench {
  readonly workspaceRoot: string
  readonly checkpoints: CheckpointService
  readonly rewind: TurnRewind
  readonly reverted: RevertedTurnsRepository
  readonly changed: string[]
  turn(input: {
    threadId?: string
    turn: number
    write?: () => Promise<void>
  }): Promise<{ startId: string; endId: string }>
  dispose(): Promise<void>
}

async function bench(): Promise<Bench> {
  const workspaceRoot = (await tempDir('review-rewind-')).path
  const checkpointsDir = (await tempDir('review-rewind-cp-')).path
  const checkpoints = createCheckpointService({ dir: checkpointsDir })
  const db = openDatabase(':memory:')
  runMigrations(db, [{ moduleId: 'review', migrations }])
  const reverted = createRevertedTurnsRepository(db.forModule('review'))
  const changed: string[] = []
  const rewind = createTurnRewind({
    checkpoints,
    reverted,
    logger: createTestLogger(),
    emitChanged: (threadId) => {
      changed.push(threadId)
    },
    now: () => 1_700_000_000_000,
  })

  return {
    workspaceRoot,
    checkpoints,
    rewind,
    reverted,
    changed,
    async turn({ threadId = 't1', turn, write }) {
      const start = (await checkpoints.create({
        workspaceRoot,
        reason: 'turn_start',
        threadId,
      }))!
      if (write !== undefined) await write()
      const end = (await checkpoints.create({
        workspaceRoot,
        reason: 'turn_end',
        threadId,
        turn,
        startId: start.id,
      }))!
      return { startId: start.id, endId: end.id }
    },
    async dispose() {
      db.close()
      await fs.rm(workspaceRoot, { recursive: true, force: true })
      await fs.rm(checkpointsDir, { recursive: true, force: true })
    },
  }
}

async function put(root: string, file: string, text: string | null): Promise<void> {
  const absolute = path.join(root, file)
  if (text === null) {
    await fs.rm(absolute, { force: true })
    return
  }
  await fs.mkdir(path.dirname(absolute), { recursive: true })
  await fs.writeFile(absolute, text, 'utf8')
}

async function read(root: string, file: string): Promise<string | null> {
  return await fs.readFile(path.join(root, file), 'utf8').catch(() => null)
}

async function errorOf(promise: Promise<unknown>): Promise<AppError> {
  return await promise.then(
    () => {
      throw new Error('这一步本该失败')
    },
    (error: unknown) => error as AppError,
  )
}

describe('review 回合改动与撤销', () => {
  test('list 按轮次升序汇总每个检查点对的改动，没有改动的轮不列', async () => {
    const b = await bench()
    await b.turn({
      turn: 1,
      write: async () => {
        await put(b.workspaceRoot, 'src/a.ts', 'one\ntwo\n')
      },
    })
    await b.turn({ turn: 2, write: async () => {} })
    await b.turn({
      turn: 3,
      write: async () => {
        await put(b.workspaceRoot, 'b.txt', 'x\n')
        await put(b.workspaceRoot, 'c.txt', 'c\n')
      },
    })

    const { turns } = await b.rewind.list('t1', b.workspaceRoot)
    expect(turns.map((entry) => entry.turn)).toEqual([1, 3])
    expect(turns[0]).toMatchObject({ fileCount: 1, added: 2, removed: 0, reverted: false })
    expect(turns[0]?.files).toEqual([{ path: 'src/a.ts', added: 2, removed: 0 }])
    expect(turns[1]).toMatchObject({ fileCount: 2, added: 2, removed: 0, reverted: false })
    expect(turns[1]?.files).toEqual([
      { path: 'b.txt', added: 1, removed: 0 },
      { path: 'c.txt', added: 1, removed: 0 },
    ])
    await b.dispose()
  })

  test('patch 取这一轮的两半：新建 before 为 null，删除 after 为 null，路径分隔符两种都认', async () => {
    const b = await bench()
    await b.turn({
      turn: 1,
      write: async () => {
        await put(b.workspaceRoot, 'src/a.ts', 'one\ntwo\n')
        await put(b.workspaceRoot, 'gone.ts', null)
      },
    })
    await put(b.workspaceRoot, 'gone.ts', 'bye\n')
    await b.turn({
      turn: 2,
      write: async () => {
        await put(b.workspaceRoot, 'src/a.ts', 'one\nTWO\n')
        await put(b.workspaceRoot, 'gone.ts', null)
      },
    })

    expect(await b.rewind.patch('t1', 1, b.workspaceRoot, 'src/a.ts')).toEqual({
      before: null,
      after: 'one\ntwo\n',
      binary: false,
    })
    expect(await b.rewind.patch('t1', 1, b.workspaceRoot, 'src\\a.ts')).toEqual({
      before: null,
      after: 'one\ntwo\n',
      binary: false,
    })
    expect(await b.rewind.patch('t1', 2, b.workspaceRoot, 'gone.ts')).toEqual({
      before: 'bye\n',
      after: null,
      binary: false,
    })
    expect((await errorOf(b.rewind.patch('t1', 1, b.workspaceRoot, 'nope.ts'))).code).toBe('review.turn_file_missing')
    expect((await errorOf(b.rewind.patch('t1', 9, b.workspaceRoot, 'src/a.ts'))).code).toBe(
      'review.rewind_not_available',
    )
    await b.dispose()
  })

  test('二进制文件只交 binary 标记与存在性', async () => {
    const b = await bench()
    await b.turn({
      turn: 1,
      write: async () => {
        await fs.writeFile(
          path.join(b.workspaceRoot, 'image.png'),
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
        )
      },
    })
    expect(await b.rewind.patch('t1', 1, b.workspaceRoot, 'image.png')).toEqual({
      before: null,
      after: '',
      binary: true,
    })
    await b.dispose()
  })

  test('preview 与 apply：恢复修改/删除文件、删除新建文件，并拒绝被外部改过的轮', async () => {
    const b = await bench()
    await put(b.workspaceRoot, 'a.txt', 'one\n')
    await put(b.workspaceRoot, 'gone.txt', 'back\n')
    await b.turn({
      turn: 1,
      write: async () => {
        await put(b.workspaceRoot, 'a.txt', 'two\n')
        await put(b.workspaceRoot, 'b.txt', 'new\n')
        await put(b.workspaceRoot, 'gone.txt', null)
      },
    })
    await put(b.workspaceRoot, 'other.txt', 'untouched\n')

    expect(await b.rewind.preview('t1', 1, b.workspaceRoot)).toEqual({
      safe: [{ path: 'a.txt' }, { path: 'b.txt' }, { path: 'gone.txt' }],
      unsafe: [],
      canApply: true,
    })
    expect(await b.rewind.apply('t1', 1, b.workspaceRoot)).toEqual({ turn: 1, reverted: true })
    expect(await read(b.workspaceRoot, 'a.txt')).toBe('one\n')
    expect(await read(b.workspaceRoot, 'b.txt')).toBeNull()
    expect(await read(b.workspaceRoot, 'gone.txt')).toBe('back\n')
    expect(await read(b.workspaceRoot, 'other.txt')).toBe('untouched\n')
    expect(b.changed).toEqual(['t1'])

    const { turns } = await b.rewind.list('t1', b.workspaceRoot)
    expect(turns[0]).toMatchObject({ turn: 1, reverted: true, added: 2, removed: 2, fileCount: 3 })
    expect((await b.rewind.patch('t1', 1, b.workspaceRoot, 'a.txt')).after).toBe('two\n')
    expect((await errorOf(b.rewind.apply('t1', 1, b.workspaceRoot))).code).toBe('review.rewind_not_available')
    expect((await errorOf(b.rewind.preview('t1', 1, b.workspaceRoot))).code).toBe('review.rewind_not_available')
    await b.dispose()
  })

  test('检查点之后磁盘又被改过：preview 报不安全，apply 整轮拒绝且不改盘', async () => {
    const b = await bench()
    await put(b.workspaceRoot, 'a.txt', 'one\n')
    await put(b.workspaceRoot, 'b.txt', 'bee\n')
    await b.turn({
      turn: 1,
      write: async () => {
        await put(b.workspaceRoot, 'a.txt', 'two\n')
        await put(b.workspaceRoot, 'b.txt', 'BEE\n')
      },
    })
    await put(b.workspaceRoot, 'a.txt', 'manual\n')

    expect(await b.rewind.preview('t1', 1, b.workspaceRoot)).toEqual({
      safe: [{ path: 'b.txt' }],
      unsafe: [{ path: 'a.txt', reason: 'externally_modified' }],
      canApply: false,
    })
    expect((await errorOf(b.rewind.apply('t1', 1, b.workspaceRoot))).code).toBe('review.rewind_unsafe')
    expect(await read(b.workspaceRoot, 'a.txt')).toBe('manual\n')
    expect(await read(b.workspaceRoot, 'b.txt')).toBe('BEE\n')
    await b.dispose()
  })

  test('只退这一轮：别的轮与线程互不影响；线程删除清掉撤销标记', async () => {
    const b = await bench()
    await b.turn({
      turn: 1,
      write: async () => {
        await put(b.workspaceRoot, 'one.txt', 'one-after\n')
      },
    })
    await b.turn({
      turn: 2,
      write: async () => {
        await put(b.workspaceRoot, 'two.txt', 'two-after\n')
      },
    })
    await b.turn({
      threadId: 't2',
      turn: 1,
      write: async () => {
        await put(b.workspaceRoot, 'other.txt', 'other\n')
      },
    })

    await b.rewind.apply('t1', 1, b.workspaceRoot)
    expect(await read(b.workspaceRoot, 'one.txt')).toBeNull()
    expect(await read(b.workspaceRoot, 'two.txt')).toBe('two-after\n')
    expect((await b.rewind.list('t1', b.workspaceRoot)).turns.map((entry) => entry.reverted)).toEqual([true, false])
    expect((await b.rewind.list('t2', b.workspaceRoot)).turns).toHaveLength(1)

    b.rewind.forgetThread('t1')
    expect((await b.rewind.list('t1', b.workspaceRoot)).turns.every((entry) => !entry.reverted)).toBe(true)
    expect((await b.rewind.list('t1', b.workspaceRoot)).turns).toHaveLength(2)
    await b.dispose()
  })

  test('没有检查点的轮：preview / apply 报 rewind_not_available', async () => {
    const b = await bench()
    expect((await errorOf(b.rewind.preview('t1', 9, b.workspaceRoot))).code).toBe('review.rewind_not_available')
    expect((await errorOf(b.rewind.apply('t1', 9, b.workspaceRoot))).code).toBe('review.rewind_not_available')
    await b.dispose()
  })

  test('撤销后等待通知：新检查点落盘时列表能读到最新一轮', async () => {
    const b = await bench()
    const created = b.turn({
      turn: 1,
      write: async () => {
        await put(b.workspaceRoot, 'a.txt', 'x\n')
      },
    })
    await created
    await waitFor(async () => (await b.rewind.list('t1', b.workspaceRoot)).turns.length === 1)
    await b.dispose()
  })
})
