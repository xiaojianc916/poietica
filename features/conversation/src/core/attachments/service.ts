import { existsSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { AppError, type Clock, createId, type Logger, mapLimited } from '@poietica/foundation'
import type { Attachment } from '../../contract/attachments'
import { MAX_ATTACHMENT_BYTES } from '../../contract/attachments/entities'
import { attachmentsErrors } from '../../contract/attachments/errors'
import { type DescribedAttachment, imageInfoOf, type ResolvedAttachment } from '../../services/attachments'
import { kindOf, mimeOf } from './mime'
import type { AttachmentsRepository, ItemRow } from './repository'

export const SWEEP_GRACE_MS = 24 * 60 * 60 * 1000
export const SWEEP_FIRST_DELAY_MS = 60_000
export const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000

const SWEEP_CONCURRENCY = 8

function assertAttachmentSize(bytes: number, name: string): void {
  if (bytes > MAX_ATTACHMENT_BYTES) throw new AppError(attachmentsErrors.too_large, `附件超过 50 MB：${name}`)
}

function decodedBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.floor(((base64.length - padding) * 3) / 4)
}

function decodeBase64(base64: string): Uint8Array {
  try {
    return Uint8Array.fromBase64(base64)
  } catch (e) {
    throw new AppError(attachmentsErrors.unreadable, '无法解码附件内容', { cause: String(e) })
  }
}

async function readForImport(p: string): Promise<Uint8Array> {
  let size: number
  try {
    const stat = statSync(p)
    if (!stat.isFile()) throw new AppError(attachmentsErrors.unreadable, '不是文件')
    size = stat.size
  } catch (e) {
    if (e instanceof AppError) throw e
    throw new AppError(attachmentsErrors.unreadable, `无法读取文件：${p}`, { cause: String(e) })
  }
  assertAttachmentSize(size, path.basename(p))
  let bytes: Uint8Array
  try {
    bytes = await readFile(p)
  } catch (e) {
    throw new AppError(attachmentsErrors.unreadable, `无法读取文件：${p}`, { cause: String(e) })
  }
  assertAttachmentSize(bytes.byteLength, path.basename(p))
  return bytes
}

export interface AttachmentsServiceDeps {
  readonly repo: AttachmentsRepository
  readonly dir: string
  readonly clock: Clock
  readonly logger: Logger
  readonly removeFile?: (file: string) => Promise<void>
}

export interface AttachmentsApi extends AttachmentsServiceDeps {
  importPaths(paths: readonly string[]): Promise<Attachment[]>
  importData(name: string, mime: string, base64: string): Promise<Attachment>
  get(id: string): Attachment
  resolve(ids: readonly string[]): readonly ResolvedAttachment[]
  describe(ids: readonly string[]): readonly DescribedAttachment[]
  retain(ids: readonly string[], ownerKey: string): void
  releaseOwner(ownerKey: string): void
  replaceOwner(ownerKey: string, ids: readonly string[]): { missing: string[] }
  copyOwner(from: string, to: string): void
  sweep(): Promise<{ items: number; files: number }>
}

export function contentPath(dir: string, sha256: string): string {
  return path.join(dir, sha256.slice(0, 2), sha256)
}

export function previewUrlOf(dir: string, sha256: string, kind: 'image' | 'file'): string | null {
  if (kind !== 'image') return null
  return pathToFileURL(contentPath(dir, sha256)).href.replace(
    /[()]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

export function attachmentOf(dir: string, row: ItemRow): Attachment {
  return {
    id: row.id,
    sha256: row.sha256,
    name: row.name,
    mime: row.mime,
    size: row.size ?? 0,
    kind: row.kind,
    createdAt: row.createdAt,
    previewUrl: previewUrlOf(dir, row.sha256, row.kind),
  }
}

export function createAttachmentsService(d: AttachmentsServiceDeps): AttachmentsApi {
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }
  const removeFile = d.removeFile ?? ((file: string) => rm(file, { force: true }))
  const sha = (id: string): ItemRow => {
    const row = d.repo.getItem(id)
    if (row === null) {
      throw new AppError(attachmentsErrors.not_found, '附件不存在')
    }
    return row
  }

  const store = async (bytes: Uint8Array, sha256: string, size: number): Promise<void> => {
    await mkdir(d.dir, { recursive: true })
    const target = contentPath(d.dir, sha256)
    const now = d.clock.now()
    if (existsSync(target)) {
      d.repo.insertFileIfAbsent({ sha256, size, createdAt: now })
      return
    }
    await mkdir(path.dirname(target), { recursive: true })
    const tmp = `${target}.tmp-${createId()}`
    await writeFile(tmp, bytes)
    try {
      await rename(tmp, target)
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => undefined)
      if (!existsSync(target)) throw e
    }
    d.repo.insertFileIfAbsent({ sha256, size, createdAt: now })
  }

  const record = (sha256: string, size: number, name: string, mime: string): Attachment => {
    const now = d.clock.now()
    const kind = kindOf(mime)
    const row: ItemRow = { id: createId(), sha256, name, mime, kind, createdAt: now, size }
    d.repo.insertItem(row)
    return attachmentOf(d.dir, row)
  }

  const importOne = async (p: string): Promise<Attachment> => {
    const bytes = await readForImport(p)
    const sha256 = Bun.SHA256.hash(bytes, 'hex')
    await store(bytes, sha256, bytes.byteLength)
    const name = path.basename(p)
    return record(sha256, bytes.byteLength, name, imageInfoOf(bytes)?.mime ?? mimeOf(name))
  }

  return {
    ...d,
    importPaths(paths) {
      return serial(async () => {
        const out: Attachment[] = []
        try {
          for (const p of paths) out.push(await importOne(p))
          return out
        } catch (e) {
          for (const attachment of out) d.repo.deleteItem(attachment.id)
          throw e
        }
      })
    },
    importData(name, mime, base64) {
      return serial(async () => {
        assertAttachmentSize(decodedBase64Bytes(base64), name)
        const bytes = decodeBase64(base64)
        assertAttachmentSize(bytes.byteLength, name)
        const sha256 = Bun.SHA256.hash(bytes, 'hex')
        await store(bytes, sha256, bytes.byteLength)
        return record(sha256, bytes.byteLength, name, imageInfoOf(bytes)?.mime ?? (mime === '' ? mimeOf(name) : mime))
      })
    },
    get(id) {
      const row = sha(id)
      const file = d.repo.getFile(row.sha256)
      return attachmentOf(d.dir, { ...row, size: file?.size ?? 0 })
    },
    resolve(ids) {
      return ids.map((id) => {
        const row = sha(id)
        return {
          id: row.id,
          name: row.name,
          mime: row.mime,
          kind: row.kind,
          path: contentPath(d.dir, row.sha256),
        }
      })
    },
    describe(ids) {
      return ids.map((id) => {
        const row = sha(id)
        const file = d.repo.getFile(row.sha256)
        return {
          id: row.id,
          sha256: row.sha256,
          name: row.name,
          mime: row.mime,
          kind: row.kind,
          size: file?.size ?? 0,
          previewUrl: previewUrlOf(d.dir, row.sha256, row.kind),
        }
      })
    },
    retain(ids, ownerKey) {
      const now = d.clock.now()
      d.repo.transaction(() => {
        for (const id of ids) d.repo.retain(ownerKey, id, now)
      })
    },
    releaseOwner(ownerKey) {
      d.repo.releaseOwner(ownerKey)
    },
    replaceOwner(ownerKey, ids) {
      return d.repo.replaceOwner(ownerKey, ids, d.clock.now())
    },
    copyOwner(from, to) {
      d.repo.copyOwner(from, to, d.clock.now())
    },
    sweep() {
      return serial(async () => {
        const cutoff = d.clock.now() - SWEEP_GRACE_MS
        const { items, orphans } = d.repo.transaction(() => {
          const ids = d.repo.unreferencedItems(cutoff)
          for (const id of ids) d.repo.deleteItem(id)
          const shas = d.repo.orphanFiles()
          for (const sha256 of shas) d.repo.deleteFile(sha256)
          return { items: ids.length, orphans: shas }
        })
        await mapLimited(orphans, SWEEP_CONCURRENCY, (sha256) =>
          removeFile(contentPath(d.dir, sha256)).catch((e: unknown) => {
            d.logger.warn('attachment file remove failed', { sha256, error: String(e) })
          }),
        )
        return { items, files: orphans.length }
      })
    },
  }
}
