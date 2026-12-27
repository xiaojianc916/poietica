import type { CheckpointService, CheckpointTurnSpan } from '@poietica/feature-checkpoints/core-api'
import { AppError, type Logger } from '@poietica/foundation'
import type { TurnChanges, TurnChangesEntry, TurnFilePatch, TurnRewindPreview } from '../contract'
import { reviewErrors } from '../contract/errors'
import type { RevertedTurnsRepository } from './rewind-repository'

export interface TurnRewindDeps {
  readonly checkpoints: CheckpointService
  readonly reverted: RevertedTurnsRepository
  readonly logger: Logger
  readonly emitChanged: (threadId: string) => void
  readonly now?: () => number
}

export interface TurnRewind {
  list(threadId: string, workspaceRoot: string): Promise<TurnChanges>
  patch(threadId: string, turn: number, workspaceRoot: string, shownPath: string): Promise<TurnFilePatch>
  preview(threadId: string, turn: number, workspaceRoot: string): Promise<TurnRewindPreview>
  apply(threadId: string, turn: number, workspaceRoot: string): Promise<{ turn: number; reverted: true }>
  forgetThread(threadId: string): void
}

function notAvailable(threadId: string, turn: number): AppError {
  return new AppError(reviewErrors.rewind_not_available, '这一轮没有可以撤销的改动', { threadId, turn })
}

function missingFile(turn: number, path: string): AppError {
  return new AppError(reviewErrors.turn_file_missing, '这一轮没有改过这个文件', { turn, path })
}

async function spanOf(
  checkpoints: CheckpointService,
  threadId: string,
  workspaceRoot: string,
  turn: number,
): Promise<CheckpointTurnSpan | null> {
  const spans = await checkpoints.turnSpans({ workspaceRoot, threadId })
  return spans.find((span) => span.turn === turn) ?? null
}

async function pathsOf(
  checkpoints: CheckpointService,
  workspaceRoot: string,
  span: CheckpointTurnSpan,
): Promise<string[]> {
  return await checkpoints.diffPaths({ workspaceRoot, from: span.start.id, to: span.end.id })
}

async function requirePaths(
  checkpoints: CheckpointService,
  threadId: string,
  turn: number,
  workspaceRoot: string,
  span: CheckpointTurnSpan,
): Promise<string[]> {
  const paths = await pathsOf(checkpoints, workspaceRoot, span)
  if (paths.length === 0) throw notAvailable(threadId, turn)
  return paths
}

async function requireSpan(
  checkpoints: CheckpointService,
  threadId: string,
  turn: number,
  workspaceRoot: string,
): Promise<CheckpointTurnSpan> {
  const span = await spanOf(checkpoints, threadId, workspaceRoot, turn)
  if (span === null) throw notAvailable(threadId, turn)
  return span
}

function checkNotReverted(reverted: RevertedTurnsRepository, threadId: string, turn: number): void {
  if (reverted.isTurnReverted(threadId, turn)) throw notAvailable(threadId, turn)
}

async function checkNotRevertedAsync(
  reverted: RevertedTurnsRepository,
  checkpoints: CheckpointService,
  threadId: string,
  turn: number,
  workspaceRoot: string,
): Promise<CheckpointTurnSpan> {
  checkNotReverted(reverted, threadId, turn)
  return await requireSpan(checkpoints, threadId, turn, workspaceRoot)
}

async function previewOf(
  checkpoints: CheckpointService,
  workspaceRoot: string,
  span: CheckpointTurnSpan,
  paths: readonly string[],
): Promise<TurnRewindPreview> {
  const drift = new Set(await checkpoints.changedPaths({ workspaceRoot, checkpoint: span.end.id }))
  const safe = paths.filter((entry) => !drift.has(entry)).map((path) => ({ path }))
  const unsafe = paths
    .filter((entry) => drift.has(entry))
    .map((path) => ({ path, reason: 'externally_modified' as const }))
  return { safe, unsafe, canApply: unsafe.length === 0 }
}

export function createTurnRewind(d: TurnRewindDeps): TurnRewind {
  const now = d.now ?? Date.now

  const list = async (threadId: string, workspaceRoot: string): Promise<TurnChanges> => {
    let spans: CheckpointTurnSpan[]
    try {
      spans = await d.checkpoints.turnSpans({ workspaceRoot, threadId })
    } catch (error) {
      d.logger.warn('checkpoint turn list failed', { threadId, error: String(error) })
      return { turns: [] }
    }
    const reverted = d.reverted.revertedTurns(threadId)
    const turns: TurnChangesEntry[] = []
    for (const span of spans) {
      try {
        const stats = await d.checkpoints.diffNumstat({
          workspaceRoot,
          from: span.start.id,
          to: span.end.id,
        })
        if (stats.length === 0) continue
        let added = 0
        let removed = 0
        const files = stats.map((entry) => {
          added += entry.added
          removed += entry.removed
          return { path: entry.path, added: entry.added, removed: entry.removed }
        })
        turns.push({
          turn: span.turn,
          fileCount: files.length,
          added,
          removed,
          reverted: reverted.has(span.turn),
          files,
        })
      } catch (error) {
        d.logger.warn('checkpoint numstat failed', { threadId, turn: span.turn, error: String(error) })
      }
    }
    return { turns }
  }

  return {
    list,

    async patch(threadId, turn, workspaceRoot, shownPath) {
      const wanted = shownPath.replaceAll('\\', '/')
      const span = await requireSpan(d.checkpoints, threadId, turn, workspaceRoot)
      const paths = await pathsOf(d.checkpoints, workspaceRoot, span)
      if (!paths.includes(wanted)) throw missingFile(turn, shownPath)
      const [before, after, stats] = await Promise.all([
        d.checkpoints.readFile({ workspaceRoot, checkpoint: span.start.id, path: wanted }),
        d.checkpoints.readFile({ workspaceRoot, checkpoint: span.end.id, path: wanted }),
        d.checkpoints.diffNumstat({ workspaceRoot, from: span.start.id, to: span.end.id }),
      ])
      const binary = stats.some((entry) => entry.path === wanted && entry.binary)
      if (binary) {
        return { before: before === null ? null : '', after: after === null ? null : '', binary: true }
      }
      return { before, after, binary: false }
    },

    async preview(threadId, turn, workspaceRoot) {
      const span = await checkNotRevertedAsync(d.reverted, d.checkpoints, threadId, turn, workspaceRoot)
      const paths = await requirePaths(d.checkpoints, threadId, turn, workspaceRoot, span)
      return await previewOf(d.checkpoints, workspaceRoot, span, paths)
    },

    async apply(threadId, turn, workspaceRoot) {
      const span = await checkNotRevertedAsync(d.reverted, d.checkpoints, threadId, turn, workspaceRoot)
      const paths = await requirePaths(d.checkpoints, threadId, turn, workspaceRoot, span)
      try {
        await d.checkpoints.restore({
          workspaceRoot,
          checkpoint: span.start.id,
          expect: span.end.id,
          paths,
        })
      } catch (error) {
        if (error instanceof AppError && error.code === 'checkpoints.conflict') {
          throw new AppError(reviewErrors.rewind_unsafe, '这些文件在这一轮之后又被改过，不能撤销', {
            cause: error.message,
          })
        }
        throw error
      }
      d.reverted.markReverted(threadId, turn, now())
      d.emitChanged(threadId)
      return { turn, reverted: true }
    },

    forgetThread(threadId) {
      d.reverted.removeThread(threadId)
    },
  }
}
