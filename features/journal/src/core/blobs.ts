import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Logger } from '@poietica/foundation'

export interface JournalBlobRef {
  readonly $journalBlob: string
  readonly $journalBytes: number
  readonly $journalPreview: string
}

export interface JournalBlobStore {
  readonly dir: string
  put(text: string): { readonly hash: string; readonly bytes: number } | null
  get(hash: string): string | null
  sweep(referenced: ReadonlySet<string>): { readonly deleted: number; readonly bytes: number }
}

const HASH_NAME = /^([0-9a-f]{64})\.json$/
const BUCKET_CHARS = 2

function removeOrphan(file: string, logger: Logger): number | null {
  try {
    const size = Number(statSync(file).size)
    rmSync(file, { force: true })
    return size
  } catch (error) {
    logger.warn('journal blob sweep failed', { event: 'journal.blob.sweep_failed', file, error })
    return null
  }
}

function sweepBucket(bucketDir: string, referenced: ReadonlySet<string>, logger: Logger): RawAmount {
  let names: string[]
  try {
    names = readdirSync(bucketDir)
  } catch {
    return EMPTY_AMOUNT
  }
  let deleted = 0
  let bytes = 0
  for (const name of names) {
    const matched = HASH_NAME.exec(name)
    if (matched === null || referenced.has(matched[1] ?? '')) continue
    const size = removeOrphan(path.join(bucketDir, name), logger)
    if (size === null) continue
    deleted += 1
    bytes += size
  }
  return { deleted, bytes }
}

interface RawAmount {
  readonly deleted: number
  readonly bytes: number
}

const EMPTY_AMOUNT: RawAmount = { deleted: 0, bytes: 0 }

export function journalBlobStore(dir: string, logger: Logger): JournalBlobStore {
  const fileOf = (hash: string): string => path.join(dir, hash.slice(0, BUCKET_CHARS), `${hash}.json`)
  return {
    dir,
    put(text) {
      const hash = createHash('sha256').update(text).digest('hex')
      const bytes = Buffer.byteLength(text)
      const file = fileOf(hash)
      if (existsSync(file)) return { hash, bytes }
      try {
        mkdirSync(path.dirname(file), { recursive: true })
        writeFileSync(file, text, 'utf8')
        return { hash, bytes }
      } catch (error) {
        logger.error('journal blob write failed', { event: 'journal.blob.write_failed', hash, error })
        return null
      }
    },
    get(hash) {
      if (HASH_NAME.exec(`${hash}.json`) === null) return null
      try {
        return readFileSync(fileOf(hash), 'utf8')
      } catch (error) {
        logger.error('journal blob missing', { event: 'journal.blob.missing', hash, error })
        return null
      }
    },
    sweep(referenced) {
      let buckets: string[]
      try {
        buckets = readdirSync(dir)
      } catch {
        return EMPTY_AMOUNT
      }
      let deleted = 0
      let bytes = 0
      for (const bucket of buckets) {
        const part = sweepBucket(path.join(dir, bucket), referenced, logger)
        deleted += part.deleted
        bytes += part.bytes
      }
      return { deleted, bytes }
    },
  }
}
