import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Logger } from '@poietica/foundation'

/**
 * Journal 大载荷的内容寻址仓库（ADR-005：「大载荷（工具长输出、图片、文件快照）按内容寻址放 blob，
 * 事件只放引用与预览」）。
 *
 * 外置的单位是**工具帧**：一段 2 MB 的输出留在事件行里，整条日志的每一份备份、每一次 VACUUM 都要为它
 * 付一遍钱；落到盘上之后行里只剩引用与预览，读回来时按 hash 还原，对调用方没有形状变化。
 *
 * 文件按 sha256 前两位分桶（一张表几千份不至于挤在一层）；重名即同一份字节，写一次就够。
 * 「谁引用了它」由事件行里的 `$journalBlob` 回答 —— `sweep` 按引用集删掉孤儿。
 */

/** 行里那份引用的形状：`get` 只认这个 hash 形态（不拿用户数据拼路径） */
export interface JournalBlobRef {
  readonly $journalBlob: string
  readonly $journalBytes: number
  readonly $journalPreview: string
}

export interface JournalBlobStore {
  readonly dir: string
  /** 存一份文本；写不进去返回 null（调用方退回内联，读不受影响） */
  put(text: string): { readonly hash: string; readonly bytes: number } | null
  /** 按 hash 取回原文；不在盘上返回 null（调用方降级，不抛） */
  get(hash: string): string | null
  /** 删掉引用集之外的 blob，返回删掉的份数与字节数 */
  sweep(referenced: ReadonlySet<string>): { readonly deleted: number; readonly bytes: number }
}

const HASH_NAME = /^([0-9a-f]{64})\.json$/
/** 分桶宽度：两层就够 —— 上一层最多 256 个目录，一个目录几百份文件 */
const BUCKET_CHARS = 2

/** 删一份孤儿 blob；删不掉（Windows 上被占用）记 warn，返回 null */
function removeOrphan(file: string, logger: Logger): number | null {
  try {
    const size = statSync(file).size
    rmSync(file, { force: true })
    return size
  } catch (error) {
    logger.warn('journal blob sweep failed', { event: 'journal.blob.sweep_failed', file, error })
    return null
  }
}

/** 一个分桶里的孤儿：引用集之外、名字是 sha256 的那几份 */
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
        /* 外置载荷写失败 = 这一帧的历史内容永久丢失，按不可恢复错误记 */
        logger.error('journal blob write failed', { event: 'journal.blob.write_failed', hash, error })
        return null
      }
    },
    get(hash) {
      /* hash 来自行里的引用，不是用户输入；仍然只认 sha256 形态，绝不拿任意字符串拼路径 */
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
        /* 还没写过任何 blob：没有目录就是空的 */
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
