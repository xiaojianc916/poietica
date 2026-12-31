import { randomUUID } from 'node:crypto'
import { rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { AppError, type Logger, mapLimited } from '@poietica/foundation'
import type {
  Checkpoint,
  CheckpointChangedPathsParams,
  CheckpointCreateParams,
  CheckpointDiffParams,
  CheckpointListParams,
  CheckpointRestoreParams,
  CheckpointRestoreResult,
  CheckpointTurnSpansParams,
} from '../../contract/checkpoints/entities'
import type {
  CheckpointCreateInput,
  CheckpointNumstat,
  CheckpointReadFileParams,
  CheckpointService,
  CheckpointTurnSpan,
} from '../../services/checkpoints'
import { appendCheckpointLog, readCheckpointLog, type StoredCheckpoint } from './checkpoint-log'
import { createShadowStore, type ShadowRepo, type ShadowStore } from './shadow-repo'

export interface CreateCheckpointServiceOptions {
  readonly dir: string
  readonly gitPath?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly logger?: Logger
  readonly now?: () => number
  readonly bigFileBytes?: number
  readonly maxUntracked?: number
  readonly keep?: number
  readonly keepMs?: number
  readonly gitTimeoutMs?: number
  readonly staleLockMs?: number
  readonly maxCachedRepos?: number
}

const BIG_FILE_BYTES = 8 * 1024 * 1024
const MAX_UNTRACKED = 20_000
const KEEP = 400
const KEEP_MS = 30 * 24 * 3600_000
const GIT_TIMEOUT_MS = 30_000
const MAX_CACHED_REPOS = 64
const PATH_CHUNK = 100
const VANISHED = /unable to (stat|index)|no such file/i
const TREE_HASH = /^[0-9a-f]{40,64}$/

interface SnapshotMeta {
  readonly reason: CheckpointCreateParams['reason']
  readonly threadId?: string
  readonly turn?: number
  readonly label?: string
  readonly startId?: string
}

type TurnEndRecord = StoredCheckpoint & { readonly turn: number }

function isTurnEndFor(record: StoredCheckpoint, threadId: string): record is TurnEndRecord {
  return record.reason === 'turn_end' && record.threadId === threadId && record.turn !== undefined
}

function latestTurnEnds(records: readonly StoredCheckpoint[], threadId: string): Map<number, TurnEndRecord> {
  const ends = new Map<number, TurnEndRecord>()
  for (const record of records) {
    if (isTurnEndFor(record, threadId)) ends.set(record.turn, record)
  }
  return ends
}

export function createCheckpointService(o: CreateCheckpointServiceOptions): CheckpointService {
  const now = o.now ?? Date.now
  const bigFileBytes = o.bigFileBytes ?? BIG_FILE_BYTES
  const maxUntracked = o.maxUntracked ?? MAX_UNTRACKED
  const logLimits = { keep: o.keep ?? KEEP, keepMs: o.keepMs ?? KEEP_MS }
  const gitTimeoutMs = o.gitTimeoutMs ?? GIT_TIMEOUT_MS
  const store: ShadowStore = createShadowStore({
    dir: o.dir,
    ...(o.gitPath === undefined ? {} : { gitPath: o.gitPath }),
    ...(o.env === undefined ? {} : { env: o.env }),
    ...(o.logger === undefined ? {} : { logger: o.logger }),
    timeoutMs: gitTimeoutMs,
    staleLockMs: o.staleLockMs ?? gitTimeoutMs * 2,
    maxCachedRepos: o.maxCachedRepos ?? MAX_CACHED_REPOS,
  })

  const normalizePaths = (root: string, paths: readonly string[]): string[] => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const entry of paths) {
      const relative = safeRelative(root, entry)
      if (seen.has(relative)) continue
      seen.add(relative)
      out.push(relative)
    }
    return out
  }

  const visiblePaths = (repo: ShadowRepo, paths: readonly string[]): string[] => {
    const relatives: string[] = []
    for (const target of [repo.dir, o.dir]) {
      const relative = path.relative(repo.root, target).split(path.sep).join('/')
      if (relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative)) relatives.push(relative)
    }
    if (relatives.length === 0) return [...paths]
    return paths.filter((entry) => !relatives.some((rel) => entry === rel || entry.startsWith(`${rel}/`)))
  }

  const loadLog = async (repo: ShadowRepo): Promise<StoredCheckpoint[]> => await readCheckpointLog(repo.dir)

  const recordOf = async (repo: ShadowRepo, checkpointId: string): Promise<StoredCheckpoint> => {
    const record = (await loadLog(repo)).find((entry) => entry.id === checkpointId)
    if (record === undefined) {
      throw new AppError('checkpoints.not_found', `找不到检查点：${checkpointId}`)
    }
    return record
  }

  const diffTree = async (
    repo: ShadowRepo,
    fromTree: string,
    toTree: string,
    args: readonly string[],
  ): Promise<string> => {
    if (fromTree === toTree) return ''
    return (await store.git(repo, [...args, fromTree, toTree])).stdout
  }

  const changedNames = async (repo: ShadowRepo, fromTree: string, toTree: string): Promise<string[]> => {
    const stdout = await diffTree(repo, fromTree, toTree, ['diff-tree', '-r', '--name-only', '-z'])
    return visiblePaths(repo, splitNul(stdout))
  }

  const excludeBigUntracked = async (repo: ShadowRepo, untracked: readonly string[]): Promise<void> => {
    const sized = await mapLimited(untracked, 32, async (entry) => {
      const info = await stat(path.join(repo.root, entry)).catch(() => null)
      return info !== null && info.isFile() && info.size > bigFileBytes ? entry : null
    })
    await store.excludeUntracked(
      repo,
      sized.filter((entry): entry is string => entry !== null),
    )
  }

  const addAll = async (repo: ShadowRepo): Promise<void> => {
    try {
      await store.git(repo, ['add', '-A', '--ignore-errors', '--', '.'])
    } catch (error) {
      if (!(error instanceof AppError) || !VANISHED.test(error.message)) throw error
    }
  }

  const buildRecord = (tree: string, meta: SnapshotMeta): StoredCheckpoint => ({
    id: randomUUID(),
    tree,
    at: now(),
    reason: meta.reason,
    ...(meta.threadId === undefined ? {} : { threadId: meta.threadId }),
    ...(meta.turn === undefined ? {} : { turn: meta.turn }),
    ...(meta.label === undefined ? {} : { label: meta.label }),
    ...(meta.startId === undefined ? {} : { startId: meta.startId }),
  })

  const take = async (repo: ShadowRepo, log: boolean, meta: SnapshotMeta): Promise<StoredCheckpoint | null> => {
    const listed = await store.git(repo, ['ls-files', '-o', '--exclude-standard', '-z'])
    const untracked = splitNul(listed.stdout)
    if (untracked.length > maxUntracked) {
      o.logger?.warn('checkpoint skipped: too many untracked files', {
        event: 'checkpoint.skipped',
        workspaceRoot: repo.root,
        untracked: untracked.length,
      })
      return null
    }
    await excludeBigUntracked(repo, untracked)
    await store.dropStaleLock(repo)
    await addAll(repo)
    const tree = (await store.git(repo, ['write-tree'])).stdout.trim()
    if (!TREE_HASH.test(tree)) {
      throw new AppError('checkpoints.git_failed', `git write-tree 返回了无效的树：${tree.slice(0, 100)}`)
    }
    const record = buildRecord(tree, meta)
    if (log) await appendCheckpointLog(repo.dir, record, logLimits)
    return record
  }

  const toCheckpoint = (record: StoredCheckpoint, workspaceRoot: string): Checkpoint => ({
    id: record.id,
    workspaceRoot,
    tree: record.tree,
    createdAt: new Date(record.at).toISOString(),
    reason: record.reason,
    ...(record.threadId === undefined ? {} : { threadId: record.threadId }),
    ...(record.turn === undefined ? {} : { turn: record.turn }),
    ...(record.label === undefined ? {} : { label: record.label }),
  })

  const existingInTree = async (
    repo: ShadowRepo,
    tree: string,
    paths: readonly string[],
  ): Promise<ReadonlySet<string>> => {
    const existing = new Set<string>()
    for (const chunk of chunks(paths, PATH_CHUNK)) {
      if (chunk.length === 0) continue
      const listed = await store.git(repo, ['ls-tree', '-r', '-z', '--name-only', tree, '--', ...chunk])
      for (const entry of splitNul(listed.stdout)) existing.add(entry)
    }
    return existing
  }

  const create = async (input: CheckpointCreateInput): Promise<Checkpoint | null> => {
    const workspaceRoot = path.resolve(input.workspaceRoot)
    const repo = await store.open(workspaceRoot)
    if (repo === null) return null
    const meta: SnapshotMeta = {
      reason: input.reason,
      ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
      ...(input.turn === undefined ? {} : { turn: input.turn }),
      ...(input.label === undefined ? {} : { label: input.label }),
      ...(input.startId === undefined ? {} : { startId: input.startId }),
    }
    return await store.serialize(workspaceRoot, async () => {
      const record = await take(repo, true, meta)
      return record === null ? null : toCheckpoint(record, workspaceRoot)
    })
  }

  const list = async (input: CheckpointListParams): Promise<Checkpoint[]> => {
    const workspaceRoot = path.resolve(input.workspaceRoot)
    const repo = await store.open(workspaceRoot)
    if (repo === null) return []
    const records = (await loadLog(repo))
      .filter((record) => input.threadId === undefined || record.threadId === input.threadId)
      .filter((record) => input.turn === undefined || record.turn === input.turn)
      .filter((record) => input.reason === undefined || record.reason === input.reason)
      .reverse()
    const limited = input.limit === undefined ? records : records.slice(0, input.limit)
    return limited.map((record) => toCheckpoint(record, workspaceRoot))
  }

  const turnSpans = async (input: CheckpointTurnSpansParams): Promise<CheckpointTurnSpan[]> => {
    const workspaceRoot = path.resolve(input.workspaceRoot)
    const repo = await store.open(workspaceRoot)
    if (repo === null) return []
    const records = await loadLog(repo)
    const byId = new Map(records.map((record) => [record.id, record]))
    return [...latestTurnEnds(records, input.threadId)]
      .sort((left, right) => left[0] - right[0])
      .flatMap(([turn, end]) => {
        const start = end.startId === undefined ? undefined : byId.get(end.startId)
        if (start === undefined) return []
        return [{ turn, start: toCheckpoint(start, workspaceRoot), end: toCheckpoint(end, workspaceRoot) }]
      })
  }

  const diffPaths = async (input: CheckpointDiffParams): Promise<string[]> => {
    const workspaceRoot = path.resolve(input.workspaceRoot)
    const repo = await store.open(workspaceRoot)
    if (repo === null) return []
    const from = await recordOf(repo, input.from)
    const to = await recordOf(repo, input.to)
    return await changedNames(repo, from.tree, to.tree)
  }

  const diffNumstat = async (input: CheckpointDiffParams): Promise<CheckpointNumstat[]> => {
    const workspaceRoot = path.resolve(input.workspaceRoot)
    const repo = await store.open(workspaceRoot)
    if (repo === null) return []
    const from = await recordOf(repo, input.from)
    const to = await recordOf(repo, input.to)
    const stdout = await diffTree(repo, from.tree, to.tree, ['diff-tree', '-r', '--numstat', '--no-renames', '-z'])
    const entries: CheckpointNumstat[] = []
    for (const record of splitNul(stdout)) {
      const first = record.indexOf('\t')
      const second = record.indexOf('\t', first + 1)
      if (first < 0 || second < 0) continue
      const added = record.slice(0, first)
      const removed = record.slice(first + 1, second)
      const binary = added === '-' || removed === '-'
      entries.push({
        path: record.slice(second + 1),
        added: binary ? 0 : Number(added),
        removed: binary ? 0 : Number(removed),
        binary,
      })
    }
    const visible = new Set(
      visiblePaths(
        repo,
        entries.map((entry) => entry.path),
      ),
    )
    return entries.filter((entry) => visible.has(entry.path))
  }

  const readFile = async (input: CheckpointReadFileParams): Promise<string | null> => {
    const workspaceRoot = path.resolve(input.workspaceRoot)
    const repo = await store.open(workspaceRoot)
    if (repo === null) return null
    const record = await recordOf(repo, input.checkpoint)
    const relative = safeRelative(workspaceRoot, input.path)
    const result = await store.git(repo, ['show', `${record.tree}:${relative}`], {
      okExitCodes: [0, 128],
      maxOutputBytes: 8 * 1024 * 1024,
    })
    return result.exitCode === 0 ? result.stdout : null
  }

  const changedPaths = async (input: CheckpointChangedPathsParams): Promise<string[]> => {
    const workspaceRoot = path.resolve(input.workspaceRoot)
    const repo = await store.open(workspaceRoot)
    if (repo === null) return []
    const target = await recordOf(repo, input.checkpoint)
    return await store.serialize(workspaceRoot, async () => {
      const current = await take(repo, false, { reason: 'manual' })
      if (current === null) {
        throw new AppError('checkpoints.git_failed', '未跟踪文件过多，无法与检查点比对')
      }
      return await changedNames(repo, current.tree, target.tree)
    })
  }

  const guardRestore = async (
    repo: ShadowRepo,
    target: StoredCheckpoint,
    expect: StoredCheckpoint,
    paths: readonly string[],
  ): Promise<StoredCheckpoint> => {
    const current = await take(repo, false, { reason: 'revert' })
    if (current === null) {
      throw new AppError('checkpoints.git_failed', '未跟踪文件过多，无法建立恢复前检查点')
    }
    const wanted = new Set(paths)
    const drift = (await changedNames(repo, current.tree, expect.tree)).filter((entry) => wanted.has(entry))
    if (drift.length > 0) {
      throw new AppError('checkpoints.conflict', '工作区在这一轮之后又被改过，恢复会覆盖这些改动', {
        paths: drift,
      })
    }
    await appendCheckpointLog(
      repo.dir,
      {
        id: randomUUID(),
        tree: current.tree,
        at: now(),
        reason: 'revert',
        label: `revert ${target.id}`,
      },
      logLimits,
    )
    return current
  }

  const applyPaths = async (
    repo: ShadowRepo,
    workspaceRoot: string,
    targetTree: string,
    currentTree: string,
    paths: readonly string[],
  ): Promise<void> => {
    const existing = await existingInTree(repo, targetTree, paths)
    const present = paths.filter((entry) => existing.has(entry))
    const absent = paths.filter((entry) => !existing.has(entry))
    const currentPaths = await existingInTree(repo, currentTree, absent)
    const removable = absent.filter((entry) => currentPaths.has(entry))
    for (const chunk of chunks(present, PATH_CHUNK)) {
      if (chunk.length === 0) continue
      await store.git(repo, ['checkout', targetTree, '--', ...chunk])
    }
    for (const chunk of chunks(removable, PATH_CHUNK)) {
      if (chunk.length === 0) continue
      await store.git(repo, ['rm', '-f', '--ignore-unmatch', '--', ...chunk])
      await Promise.all(chunk.map((entry) => rm(path.join(workspaceRoot, entry), { force: true })))
    }
  }

  const restore = async (input: CheckpointRestoreParams): Promise<CheckpointRestoreResult> => {
    const workspaceRoot = path.resolve(input.workspaceRoot)
    const repo = await store.open(workspaceRoot)
    if (repo === null) throw new AppError('checkpoints.git_failed', `工作区不可用：${workspaceRoot}`)
    const paths = normalizePaths(workspaceRoot, input.paths)
    return await store.serialize(workspaceRoot, async () => {
      const target = await recordOf(repo, input.checkpoint)
      const expect = await recordOf(repo, input.expect)
      const current = await guardRestore(repo, target, expect, paths)
      await applyPaths(repo, workspaceRoot, target.tree, current.tree, paths)
      return { restored: paths }
    })
  }

  return { create, list, turnSpans, diffPaths, diffNumstat, changedPaths, readFile, restore }
}

function splitNul(stdout: string): string[] {
  return stdout.split('\u0000').filter((line) => line.length > 0)
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size))
  return out
}

function safeRelative(workspaceRoot: string, input: string): string {
  const absolute = path.resolve(workspaceRoot, input)
  const relative = path.relative(workspaceRoot, absolute)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new AppError('checkpoints.invalid_path', `路径不在工作区内：${input}`)
  }
  return relative.split(path.sep).join('/')
}
