import fs from 'node:fs/promises'
import path from 'node:path'
import { computeFile } from '@poietica/diff'
import type { Checkpoint } from '@poietica/feature-checkpoints/contract'
import {
  CHECKPOINT_TURN_END_LABEL,
  CHECKPOINT_TURN_START_LABEL,
  type CheckpointService,
} from '@poietica/feature-checkpoints/core-api'
import { AppError, invariant, type Logger, mapLimited } from '@poietica/foundation'
import type { TurnChanges, TurnChangesEntry, TurnFilePatch, TurnRewindPreview } from '../contract'
import { reviewErrors } from '../contract/errors'
import type { TurnFileRow, TurnFilesRepository } from './turn-files-repository'

export interface TurnRewindDeps {
  readonly repo: TurnFilesRepository
  readonly logger: Logger
  readonly checkpoints?: CheckpointService
  readonly emitChanged: (threadId: string) => void
  readonly now?: () => number
}

export interface TurnRewind {
  record(fact: {
    readonly threadId: string
    readonly turn: number
    readonly workspaceRoot: string
    readonly path: string
    readonly before: string | null
    readonly after: string | null
  }): void
  list(threadId: string, workspaceRoot: string): Promise<TurnChanges>
  patch(threadId: string, turn: number, workspaceRoot: string, shownPath: string): Promise<TurnFilePatch>
  preview(threadId: string, turn: number, workspaceRoot: string): Promise<TurnRewindPreview>
  apply(threadId: string, turn: number, workspaceRoot: string): Promise<{ turn: number; reverted: true }>
  forgetThread(threadId: string): void
}

const FILE_CONCURRENCY = 8

function statOf(before: string | null, after: string | null): { added: number; removed: number } {
  const stat = computeFile('', before ?? '', after ?? '').stat

  return { added: stat.added, removed: stat.removed }
}

async function readIfPresent(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8')
  } catch {
    return null
  }
}

function displayPath(workspaceRoot: string, absolute: string): string {
  return path.relative(workspaceRoot, absolute).split(path.sep).join('/')
}

function notAvailable(threadId: string, turn: number): AppError {
  return new AppError(reviewErrors.rewind_not_available, '这一轮没有可以撤销的改动', { threadId, turn })
}

interface TurnCheckpoints {
  readonly start: Checkpoint
  readonly end: Checkpoint
}

async function turnCheckpoints(
  checkpoints: CheckpointService,
  threadId: string,
  workspaceRoot: string,
  turn: number,
  logger: Logger,
): Promise<TurnCheckpoints | null> {
  try {
    const all = await checkpoints.list(workspaceRoot, 2_000)
    const mine = all.filter((entry) => entry.threadId === threadId).reverse()
    const start = mine.filter((entry) => entry.label === CHECKPOINT_TURN_START_LABEL)[turn - 1]
    const end = mine.filter((entry) => entry.label === CHECKPOINT_TURN_END_LABEL)[turn - 1]
    return start !== undefined && end !== undefined ? { start, end } : null
  } catch (error) {
    logger.warn('checkpoint lookup failed', { threadId, error: String(error) })
    return null
  }
}

interface CheckpointPlan extends TurnCheckpoints {
  readonly paths: readonly string[]
}

async function checkpointPlan(
  checkpoints: CheckpointService,
  threadId: string,
  workspaceRoot: string,
  turn: number,
  logger: Logger,
): Promise<CheckpointPlan | null> {
  const found = await turnCheckpoints(checkpoints, threadId, workspaceRoot, turn, logger)
  if (found === null) return null
  try {
    const paths = await checkpoints.diffPaths({ workspaceRoot, from: found.start.id, to: found.end.id })
    return paths.length === 0 ? null : { ...found, paths }
  } catch (error) {
    logger.warn('checkpoint diff unavailable; falling back to ledger', {
      threadId,
      turn,
      error: String(error),
    })
    return null
  }
}

async function isBinaryPath(
  checkpoints: CheckpointService,
  workspaceRoot: string,
  plan: CheckpointPlan,
  path: string,
  logger: Logger,
): Promise<boolean> {
  try {
    const stats = await checkpoints.diffNumstat({ workspaceRoot, from: plan.start.id, to: plan.end.id })
    return stats.some((entry) => entry.path === path && entry.binary)
  } catch (error) {
    logger.warn('checkpoint numstat failed; treating patch as text', { path, error: String(error) })
    return false
  }
}

async function checkpointPatch(
  checkpoints: CheckpointService,
  workspaceRoot: string,
  plan: CheckpointPlan,
  wanted: string,
  logger: Logger,
): Promise<TurnFilePatch> {
  const [before, after, binary] = await Promise.all([
    checkpoints.readFile({ workspaceRoot, checkpoint: plan.start.id, path: wanted }),
    checkpoints.readFile({ workspaceRoot, checkpoint: plan.end.id, path: wanted }),
    isBinaryPath(checkpoints, workspaceRoot, plan, wanted, logger),
  ])
  if (binary) {
    return { before: before === null ? null : '', after: after === null ? null : '', binary: true }
  }
  return { before, after, binary: false }
}

async function restoreCheckpointPlan(
  checkpoints: CheckpointService,
  workspaceRoot: string,
  plan: CheckpointPlan,
): Promise<void> {
  try {
    await checkpoints.restore({
      workspaceRoot,
      checkpoint: plan.start.id,
      expect: plan.end.id,
      paths: [...plan.paths],
    })
  } catch (error) {
    if (error instanceof AppError && error.code === 'checkpoints.conflict') {
      throw new AppError(reviewErrors.rewind_unsafe, '这些文件在这一轮之后又被改过，不能撤销', {
        cause: error.message,
      })
    }
    throw error
  }
}

async function previewCheckpointPlan(
  checkpoints: CheckpointService,
  workspaceRoot: string,
  plan: CheckpointPlan,
): Promise<TurnRewindPreview> {
  const drift = new Set(await checkpoints.changedPaths({ workspaceRoot, checkpoint: plan.end.id }))
  const safe = plan.paths.filter((entry) => !drift.has(entry)).map((entry) => ({ path: entry }))
  const unsafe = plan.paths
    .filter((entry) => drift.has(entry))
    .map((entry) => ({ path: entry, reason: 'externally_modified' as const }))
  return { safe, unsafe, canApply: unsafe.length === 0 }
}

interface CheckpointTurnSummary {
  readonly files: readonly { readonly path: string; readonly added: number; readonly removed: number }[]
}

async function checkpointSummaries(
  checkpoints: CheckpointService,
  threadId: string,
  workspaceRoot: string,
  logger: Logger,
  haveLedger: ReadonlySet<number>,
): Promise<Map<number, CheckpointTurnSummary>> {
  const summaries = new Map<number, CheckpointTurnSummary>()
  try {
    const all = await checkpoints.list(workspaceRoot, 2_000)
    const mine = all.filter((entry) => entry.threadId === threadId).reverse()
    const starts = mine.filter((entry) => entry.label === CHECKPOINT_TURN_START_LABEL)
    const ends = mine.filter((entry) => entry.label === CHECKPOINT_TURN_END_LABEL)
    const count = Math.min(starts.length, ends.length)
    for (let index = 0; index < count; index++) {
      if (haveLedger.has(index + 1)) continue
      const start = starts[index]
      const end = ends[index]
      if (start === undefined || end === undefined) continue
      try {
        const files = await checkpoints.diffNumstat({ workspaceRoot, from: start.id, to: end.id })
        if (files.length > 0) summaries.set(index + 1, { files })
      } catch (error) {
        logger.warn('checkpoint numstat failed', { threadId, turn: index + 1, error: String(error) })
      }
    }
  } catch (error) {
    logger.warn('checkpoint turn list failed', { threadId, error: String(error) })
  }
  return summaries
}

interface Restore {
  readonly path: string
  readonly target: string | null
  readonly after: string | null
}

async function restore(one: Restore): Promise<void> {
  if (one.target === null) {
    await fs.rm(one.path, { force: true })
    return
  }
  await fs.mkdir(path.dirname(one.path), { recursive: true })
  await fs.writeFile(one.path, one.target, 'utf8')
}

async function rollback(done: readonly Restore[], logger: Logger): Promise<void> {
  await mapLimited(done, FILE_CONCURRENCY, async (one) => {
    try {
      if (one.after === null) {
        await fs.rm(one.path, { force: true })
        return
      }
      await fs.writeFile(one.path, one.after, 'utf8')
    } catch (e) {
      logger.warn('turn rewind rollback failed', { path: one.path, error: String(e) })
    }
  })
}

type Obstacle = { path: string; reason: 'externally_modified' | 'missing' }

async function ledgerPreview(rows: readonly TurnFileRow[], workspaceRoot: string): Promise<TurnRewindPreview> {
  const safe: { path: string }[] = []
  const unsafe: Obstacle[] = []
  const checked = await mapLimited(rows, FILE_CONCURRENCY, async (row) => ({
    row,
    current: await readIfPresent(row.path),
  }))
  for (const { row, current } of checked) {
    const shown = displayPath(workspaceRoot, row.path)
    if (current === row.after) safe.push({ path: shown })
    else
      unsafe.push({ path: shown, reason: current === null && row.after !== null ? 'missing' : 'externally_modified' })
  }
  return { safe, unsafe, canApply: unsafe.length === 0 }
}

async function verified(rows: readonly TurnFileRow[], workspaceRoot: string): Promise<Restore[]> {
  const checked = await mapLimited(rows, FILE_CONCURRENCY, async (row) => ({
    row,
    current: await readIfPresent(row.path),
  }))
  const targets: Restore[] = []
  const unsafe: Obstacle[] = []
  for (const { row, current } of checked) {
    if (current !== row.after) {
      unsafe.push({
        path: displayPath(workspaceRoot, row.path),
        reason: current === null && row.after !== null ? 'missing' : 'externally_modified',
      })
      continue
    }
    targets.push({ path: row.path, target: row.before, after: row.after })
  }
  if (unsafe.length > 0) {
    throw new AppError(reviewErrors.rewind_unsafe, '这些文件在此期间被改过，不能撤销', { unsafe })
  }
  invariant(targets.length === rows.length, '核过的落点与账本行数对不上')

  return targets
}

async function restoreAll(targets: readonly Restore[], workspaceRoot: string, logger: Logger): Promise<void> {
  const done: Restore[] = []
  for (const one of targets) {
    try {
      await restore(one)
      done.push(one)
    } catch (e) {
      await rollback(done, logger)
      throw new AppError(reviewErrors.rewind_unsafe, '撤销时写文件失败，已经放回原样', {
        path: displayPath(workspaceRoot, one.path),
        error: String(e),
      })
    }
  }
}

export function createTurnRewind(d: TurnRewindDeps): TurnRewind {
  const now = d.now ?? Date.now

  const list = async (threadId: string, workspaceRoot: string): Promise<TurnChanges> => {
    const byTurn = new Map<number, TurnFileRow[]>()
    for (const row of d.repo.listByThread(threadId)) {
      const held = byTurn.get(row.turn)
      if (held === undefined) byTurn.set(row.turn, [row])
      else held.push(row)
    }
    const summaries =
      d.checkpoints === undefined
        ? new Map<number, CheckpointTurnSummary>()
        : await checkpointSummaries(d.checkpoints, threadId, workspaceRoot, d.logger, new Set(byTurn.keys()))
    const reverted = d.repo.revertedTurns(threadId)
    const turns: TurnChangesEntry[] = []
    const turnNumbers = [...new Set([...byTurn.keys(), ...summaries.keys()])].sort((a, b) => a - b)
    for (const turn of turnNumbers) {
      const rows = byTurn.get(turn) ?? []
      const summary = summaries.get(turn)
      let added = 0
      let removed = 0
      const files =
        summary === undefined
          ? rows.map((row) => {
              const stat = statOf(row.before, row.after)
              added += stat.added
              removed += stat.removed

              return { path: displayPath(workspaceRoot, row.path), added: stat.added, removed: stat.removed }
            })
          : summary.files.map((file) => {
              added += file.added
              removed += file.removed
              return { path: file.path, added: file.added, removed: file.removed }
            })
      turns.push({
        turn,
        fileCount: files.length,
        added,
        removed,
        reverted: reverted.has(turn) || (rows.length > 0 && rows.every((row) => row.state === 'reverted')),
        files,
      })
    }

    return { turns }
  }

  const preview = async (threadId: string, turn: number, workspaceRoot: string): Promise<TurnRewindPreview> => {
    const rows = d.repo.listByTurn(threadId, turn)
    const alreadyReverted =
      d.repo.isTurnReverted(threadId, turn) || (rows.length > 0 && rows.every((row) => row.state === 'reverted'))
    if (alreadyReverted) throw notAvailable(threadId, turn)

    const checkpoints = d.checkpoints
    if (checkpoints !== undefined) {
      const plan = await checkpointPlan(checkpoints, threadId, workspaceRoot, turn, d.logger)
      if (plan !== null) {
        try {
          return await previewCheckpointPlan(checkpoints, workspaceRoot, plan)
        } catch (error) {
          d.logger.warn('checkpoint preview failed; falling back to ledger', {
            threadId,
            turn,
            error: String(error),
          })
        }
      }
    }

    if (rows.length === 0) throw notAvailable(threadId, turn)
    return await ledgerPreview(rows, workspaceRoot)
  }

  return {
    record(fact) {
      d.repo.upsert({
        threadId: fact.threadId,
        turn: fact.turn,
        path: path.resolve(fact.workspaceRoot, fact.path),
        before: fact.before,
        after: fact.after,
        createdAt: now(),
      })
      d.emitChanged(fact.threadId)
    },

    list,

    async patch(threadId, turn, workspaceRoot, shownPath) {
      const wanted = shownPath.replaceAll('\\', '/')
      const row = d.repo.listByTurn(threadId, turn).find((held) => displayPath(workspaceRoot, held.path) === wanted)

      if (row !== undefined) return { before: row.before, after: row.after, binary: false }

      const checkpoints = d.checkpoints
      if (checkpoints !== undefined) {
        const plan = await checkpointPlan(checkpoints, threadId, workspaceRoot, turn, d.logger)
        if (plan?.paths.includes(wanted) === true) {
          return await checkpointPatch(checkpoints, workspaceRoot, plan, wanted, d.logger)
        }
      }

      throw new AppError(reviewErrors.turn_file_missing, '这一轮没有改过这个文件', { turn, path: shownPath })
    },

    preview,

    async apply(threadId, turn, workspaceRoot) {
      const rows = d.repo.listByTurn(threadId, turn)
      const alreadyReverted =
        d.repo.isTurnReverted(threadId, turn) || (rows.length > 0 && rows.every((row) => row.state === 'reverted'))
      if (alreadyReverted) throw notAvailable(threadId, turn)
      const checkpoints = d.checkpoints
      if (checkpoints !== undefined) {
        const plan = await checkpointPlan(checkpoints, threadId, workspaceRoot, turn, d.logger)
        if (plan !== null) {
          await restoreCheckpointPlan(checkpoints, workspaceRoot, plan)
          d.repo.markReverted(threadId, turn, now())
          d.emitChanged(threadId)
          return { turn, reverted: true }
        }
      }
      if (rows.length === 0) throw notAvailable(threadId, turn)
      const targets = await verified(rows, workspaceRoot)
      await restoreAll(targets, workspaceRoot, d.logger)
      d.repo.markReverted(threadId, turn, now())
      d.emitChanged(threadId)

      return { turn, reverted: true }
    },

    forgetThread(threadId) {
      d.repo.removeThread(threadId)
    },
  }
}
