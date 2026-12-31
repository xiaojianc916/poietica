import { appendFile, readFile, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CheckpointReason } from '../../contract/checkpoints/entities'

export interface StoredCheckpoint {
  readonly id: string
  readonly tree: string
  readonly at: number
  readonly reason: CheckpointReason
  readonly threadId?: string
  readonly turn?: number
  readonly label?: string
  readonly startId?: string
}

export interface CheckpointLogLimits {
  readonly keep: number
  readonly keepMs: number
}

const REASONS: ReadonlySet<string> = new Set(['turn_start', 'turn_end', 'manual', 'revert'])
const TREE_HASH = /^[0-9a-f]{40,64}$/

export function checkpointLogFile(shadowDir: string): string {
  return path.join(shadowDir, 'checkpoints.jsonl')
}

function textField(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function turnField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

function parseRecord(line: string): StoredCheckpoint | null {
  if (line.trim() === '') return null
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const id = textField(record.id)
  const tree = textField(record.tree)
  const reason = textField(record.reason)
  const at = typeof record.at === 'number' && Number.isFinite(record.at) ? record.at : undefined
  if (id === undefined || tree === undefined || at === undefined || reason === undefined) return null
  if (!TREE_HASH.test(tree) || !REASONS.has(reason)) return null
  const threadId = textField(record.threadId)
  const turn = turnField(record.turn)
  const label = textField(record.label)
  const startId = textField(record.startId)
  return {
    id,
    tree,
    at,
    reason: reason as CheckpointReason,
    ...(threadId === undefined ? {} : { threadId }),
    ...(turn === undefined ? {} : { turn }),
    ...(label === undefined ? {} : { label }),
    ...(startId === undefined ? {} : { startId }),
  }
}

export async function readCheckpointLog(shadowDir: string): Promise<StoredCheckpoint[]> {
  let text = ''
  try {
    text = await readFile(checkpointLogFile(shadowDir), 'utf8')
  } catch {
    return []
  }
  const records: StoredCheckpoint[] = []
  for (const line of text.split(/\r?\n/)) {
    const record = parseRecord(line)
    if (record !== null) records.push(record)
  }
  return records
}

export async function appendCheckpointLog(
  shadowDir: string,
  record: StoredCheckpoint,
  limits: CheckpointLogLimits,
): Promise<void> {
  const file = checkpointLogFile(shadowDir)
  await appendFile(file, `${JSON.stringify(record)}\n`, 'utf8')
  const info = await stat(file).catch(() => null)
  if (info === null || info.size < limits.keep * 2 * 256) return
  const records = await readCheckpointLog(shadowDir)
  const kept = records.filter((entry) => record.at - entry.at < limits.keepMs).slice(-limits.keep)
  const tmp = `${file}.tmp`
  const body = kept.length === 0 ? '' : `${kept.map((entry) => JSON.stringify(entry)).join('\n')}\n`
  await writeFile(tmp, body, 'utf8')
  await rename(tmp, file)
}
