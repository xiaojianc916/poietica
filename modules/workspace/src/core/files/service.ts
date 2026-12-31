import type { Dirent } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import type {
  DirectoryListing,
  FileContent,
  FileEntry,
  FileEntryKind,
  FileSearchHit,
  LocatedFile,
} from '../../contract/files'
import { filesErrors } from '../../contract/files/errors'
import { imageMimeOf } from '../../contract/files/media'
import { decodeText } from './decode'
import { fsFailure, resolveReal } from './paths'

export const LIST_LIMIT = 2000
export const TEXT_LIMIT = 1024 * 1024
export const IMAGE_PREVIEW_LIMIT = 12 * 1024 * 1024
const WALK_LIMIT = 20_000
const SEARCH_LIMIT = 200
const LISTING_TTL_MS = 10_000

export interface FilesGit {
  ignored(root: string, candidates: readonly string[]): Promise<ReadonlySet<string>>
  files(root: string): Promise<readonly string[] | null>
}

export interface FilesService {
  list(root: string, input: string): Promise<DirectoryListing>
  read(root: string, input: string): Promise<FileContent>
  locate(root: string, input: string): Promise<LocatedFile>
  search(root: string, query: string, limit?: number): Promise<{ hits: FileSearchHit[]; truncated: boolean }>
  invalidate(root: string): void
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function joinRelative(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}

async function kindOf(entry: Dirent, absolute: string): Promise<FileEntryKind> {
  if (entry.isDirectory()) return 'directory'
  if (!entry.isSymbolicLink()) return 'file'
  try {
    return (await stat(absolute)).isDirectory() ? 'directory' : 'file'
  } catch {
    return 'file'
  }
}

function byKindThenName(left: FileEntry, right: FileEntry): number {
  if (left.kind !== right.kind) return left.kind === 'directory' ? -1 : 1
  return collator.compare(left.name, right.name)
}

async function readHead(file: string, length: number): Promise<Uint8Array> {
  const handle = await open(file, 'r')
  try {
    const buffer = new Uint8Array(length)
    const { bytesRead } = await handle.read(buffer, 0, length, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

async function walk(root: string): Promise<readonly string[]> {
  const found: string[] = []
  const pending: string[] = ['']
  while (pending.length > 0 && found.length < WALK_LIMIT) {
    const dir = pending.shift() ?? ''
    const entries = await readdir(path.join(root, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue
      const relative = joinRelative(dir, entry.name)
      if (entry.isDirectory()) pending.push(relative)
      else found.push(relative)
    }
  }
  return found.slice(0, WALK_LIMIT)
}

interface MatchedPath {
  readonly path: string
  readonly rank: number
}

function rank(base: string, last: string): number {
  if (base.startsWith(last)) return 0
  if (base.includes(last)) return 1
  return 2
}

function compare(left: MatchedPath, right: MatchedPath): number {
  return left.rank - right.rank || left.path.length - right.path.length || collator.compare(left.path, right.path)
}

function retain(held: MatchedPath[], candidate: MatchedPath, capacity: number): void {
  if (held.length === capacity && compare(candidate, held[0]!) >= 0) return
  let at = held.length
  held.push(candidate)
  while (at > 0) {
    const parent = (at - 1) >> 1
    if (compare(held[parent]!, candidate) >= 0) break
    held[at] = held[parent]!
    at = parent
  }
  held[at] = candidate
  if (held.length <= capacity) return

  const tail = held.pop()!
  if (held.length === 0) return
  at = 0
  for (;;) {
    let child = at * 2 + 1
    if (child >= held.length) break
    if (child + 1 < held.length && compare(held[child + 1]!, held[child]!) > 0) child += 1
    if (compare(tail, held[child]!) >= 0) break
    held[at] = held[child]!
    at = child
  }
  held[at] = tail
}

export function matchPaths(
  files: readonly string[],
  query: string,
  limit: number,
): { hits: string[]; truncated: boolean } {
  const terms = query
    .toLowerCase()
    .split(/\s+/u)
    .filter((term) => term !== '')
  const last = terms.at(-1)
  if (last === undefined) return { hits: [], truncated: false }
  const matched: MatchedPath[] = []
  const capacity = limit + 1
  for (const file of files) {
    const lower = file.toLowerCase()
    if (!terms.every((term) => lower.includes(term))) continue
    const base = lower.slice(lower.lastIndexOf('/') + 1)
    retain(matched, { path: file, rank: rank(base, last) }, capacity)
  }
  matched.sort(compare)
  return { hits: matched.slice(0, limit).map((entry) => entry.path), truncated: matched.length > limit }
}

export function createFilesService(d: { readonly git: FilesGit; readonly now?: () => number }): FilesService {
  const now = d.now ?? Date.now
  const listings = new Map<string, { readonly at: number; readonly files: Promise<readonly string[]> }>()

  const listingOf = (root: string): Promise<readonly string[]> => {
    const held = listings.get(root)
    if (held !== undefined && now() - held.at < LISTING_TTL_MS) return held.files
    const files = d.git
      .files(root)
      .then((tracked) => tracked ?? walk(root))
      .catch((cause: unknown) => {
        listings.delete(root)
        throw cause
      })
    listings.set(root, { at: now(), files })
    return files
  }

  return {
    async list(root, input) {
      const at = await resolveReal(root, input)
      const dirents = await readdir(at.real, { withFileTypes: true }).catch((cause: unknown) => {
        throw fsFailure(cause, input)
      })
      const visible = dirents.filter((entry) => entry.name !== '.git')
      const entries = await Promise.all(
        visible.map(async (entry): Promise<FileEntry> => ({
          name: entry.name,
          path: joinRelative(at.relative, entry.name),
          kind: await kindOf(entry, path.join(at.real, entry.name)),
          ignored: false,
        })),
      )
      entries.sort(byKindThenName)
      const kept = entries.slice(0, LIST_LIMIT)
      const asked = kept.map((entry) => (entry.kind === 'directory' ? `${entry.path}/` : entry.path))
      const ignored = await d.git.ignored(root, asked)
      return {
        path: at.relative,
        entries: kept.map((entry, index) => ({ ...entry, ignored: ignored.has(asked[index] ?? '') })),
        truncated: entries.length > LIST_LIMIT,
      }
    },

    async read(root, input) {
      const at = await resolveReal(root, input)
      const info = await stat(at.real).catch((cause: unknown) => {
        throw fsFailure(cause, input)
      })
      if (info.isDirectory()) throw new AppError(filesErrors.is_directory, `是目录：${input}`, { path: input })
      const stamp = { path: at.relative, size: info.size, mtimeMs: info.mtimeMs }
      const mime = imageMimeOf(at.relative)
      if (mime !== null) {
        const dataUrl =
          info.size > IMAGE_PREVIEW_LIMIT
            ? null
            : await readHead(at.real, info.size)
                .then((bytes) => `data:${mime};base64,${bytes.toBase64()}`)
                .catch((cause: unknown) => {
                  throw fsFailure(cause, input)
                })
        return { kind: 'image', ...stamp, mime, dataUrl }
      }
      const truncated = info.size > TEXT_LIMIT
      const head = await readHead(at.real, Math.min(info.size, TEXT_LIMIT)).catch((cause: unknown) => {
        throw fsFailure(cause, input)
      })
      const decoded = decodeText(head, truncated)
      if (decoded === null) return { kind: 'binary', ...stamp }
      return { kind: 'text', ...stamp, ...decoded, truncated }
    },

    async locate(root, input) {
      const at = await resolveReal(root, input)
      const info = await stat(at.real).catch((cause: unknown) => {
        throw fsFailure(cause, input)
      })
      return { path: at.relative, absolutePath: at.absolute, kind: info.isDirectory() ? 'directory' : 'file' }
    },

    async search(root, query, limit = SEARCH_LIMIT) {
      const files = await listingOf(root)
      const found = matchPaths(files, query, limit)
      return { hits: found.hits.map((file) => ({ path: file })), truncated: found.truncated }
    },

    invalidate(root) {
      listings.delete(root)
    },
  }
}
