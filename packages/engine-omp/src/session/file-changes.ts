import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { mapLimited } from '@poietica/foundation'

/*
 * 工具写文件的前后正文。撤销一轮的改动只能靠它：写完之后工作区里只剩新内容，
 * 谁事后去读都拿不回写之前那一份。所以读是在**工具开跑之前**做的那一下。
 *
 * 只认会写文件的工具，且只认文本：二进制（含 NUL）、超大文件、读不到的一律不记 ——
 * 记一份读不准的 before 比不记更糟，撤销时会把文件写成别的东西。
 *
 * omp 知识 #23：`edit` 的产出 details 里，`oldText` 是改之前的原文（新建时为 undefined），
 * `newText` 是改之后的（删除时为 undefined）；一次编辑改多个文件时在 `perFileResults` 里逐条给，
 * 单文件时平铺在 details 上。超大快照会被 `pruneOversizedEditSnapshots` 抹掉（同一格多一条
 * `snapshotsPruned` 标记）—— 那几档都得退回到开工前抄下的那一份，不能拿 undefined 当空串。
 */

const WRITE_TOOLS: ReadonlySet<string> = new Set(['apply_patch', 'ast_edit', 'edit', 'notebook', 'write'])

const MAX_BYTES = 4 * 1024 * 1024

const READ_CONCURRENCY = 8

const PATH_KEYS = ['path', 'file_path'] as const
const PATH_LIST_KEYS = ['paths'] as const

function stringsOf(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one !== '') : []
}

function bagOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

export function writePathsOf(toolName: string, input: unknown): readonly string[] {
  if (!WRITE_TOOLS.has(toolName)) {
    return []
  }

  const args = bagOf(input)

  if (args === undefined) {
    return []
  }

  const found: string[] = []

  for (const key of PATH_KEYS) {
    const value = args[key]

    if (typeof value === 'string' && value !== '') {
      found.push(value)
    }
  }

  for (const key of PATH_LIST_KEYS) {
    found.push(...stringsOf(args[key]))
  }

  return found
}

export async function readText(absolute: string): Promise<string | null | undefined> {
  try {
    const info = await stat(absolute)

    if (!info.isFile() || info.size > MAX_BYTES) {
      return null
    }

    const text = await readFile(absolute, 'utf8')

    return text.includes('\u0000') ? null : text
  } catch (error) {
    return isMissing(error) ? undefined : null
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && String(error.code) === 'ENOENT'
}

export async function captureBefore(
  cwd: string,
  paths: readonly string[],
): Promise<Map<string, string | null | undefined>> {
  const unique: string[] = []
  const seen = new Set<string>()

  for (const raw of paths) {
    const absolute = path.resolve(cwd, raw)

    if (seen.has(absolute)) {
      continue
    }

    seen.add(absolute)
    unique.push(absolute)
  }

  const read = await mapLimited(unique, READ_CONCURRENCY, async (absolute) => ({
    absolute,
    text: await readText(absolute),
  }))
  const held = new Map<string, string | null | undefined>()

  for (const { absolute, text } of read) {
    if (text !== null) {
      held.set(absolute, text)
    }
  }

  return held
}

interface ResultEntry {
  readonly path: string
  readonly before: string | null | undefined
  readonly after: string | null | undefined
}

function textOrUndefined(value: unknown): string | null | undefined {
  return typeof value === 'string' ? value : undefined
}

function entryOf(raw: unknown): ResultEntry | null {
  const entry = bagOf(raw)
  const at = entry?.path

  if (typeof at !== 'string' || at === '') {
    return null
  }

  return { path: at, before: textOrUndefined(entry?.oldText), after: textOrUndefined(entry?.newText) }
}

function entriesOf(details: unknown): readonly ResultEntry[] {
  const bag = bagOf(details)

  if (bag === undefined) {
    return []
  }

  const many = bag.perFileResults
  const source = Array.isArray(many) ? many : [bag]

  return source.map(entryOf).filter((entry): entry is ResultEntry => entry !== null)
}

export interface FileWrite {
  readonly path: string
  readonly before: string | null
  readonly after: string | null
}

async function changeOfEntry(
  cwd: string,
  entry: ResultEntry,
  captured: ReadonlyMap<string, string | null | undefined>,
): Promise<FileWrite | null> {
  const absolute = path.resolve(cwd, entry.path)
  const before = entry.before ?? captured.get(absolute) ?? null
  const read = entry.after === undefined ? await readText(absolute) : entry.after

  if (read === null) {
    return null
  }

  const after = read ?? null

  return before === after ? null : { path: absolute, before, after }
}

async function changeOfCaptured(absolute: string, before: string | null | undefined): Promise<FileWrite | null> {
  const read = await readText(absolute)

  if (read === null || read === before) {
    return null
  }

  return { path: absolute, before: before ?? null, after: read ?? null }
}

export async function changesOf(
  cwd: string,
  toolName: string,
  result: { readonly details?: unknown; readonly isError: boolean },
  captured: ReadonlyMap<string, string | null | undefined>,
): Promise<readonly FileWrite[]> {
  if (result.isError || !WRITE_TOOLS.has(toolName)) {
    return []
  }

  const entries = entriesOf(result.details)
  const seen = new Set(entries.map((entry) => path.resolve(cwd, entry.path)))
  const [fromDetails, fromCaptured] = await Promise.all([
    mapLimited(entries, READ_CONCURRENCY, (entry) => changeOfEntry(cwd, entry, captured)),
    mapLimited(
      [...captured].filter(([absolute]) => !seen.has(absolute)),
      READ_CONCURRENCY,
      ([absolute, before]) => changeOfCaptured(absolute, before),
    ),
  ])
  const changes: FileWrite[] = []

  for (const change of [...fromDetails, ...fromCaptured]) {
    if (change !== null) {
      changes.push(change)
    }
  }

  return changes
}
