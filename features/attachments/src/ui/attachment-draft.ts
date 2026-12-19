export const MAX_DRAFT_ATTACHMENT_BYTES = 50 * 1024 * 1024

export interface DraftAttachmentView {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly kind: 'image' | 'file'
  readonly previewUrl: string | null
  readonly previewData?: string
  readonly sha256?: string
}

const BASE64_CHUNK = 0x6000
const BINARY_CHUNK = 0x1000

function binaryStringOf(bytes: Uint8Array, start: number, end: number): string {
  let binary = ''
  for (let at = start; at < end; at += BINARY_CHUNK) {
    const slice = bytes.subarray(at, Math.min(end, at + BINARY_CHUNK))
    binary += String.fromCharCode.apply(null, slice as unknown as number[])
  }
  return binary
}

export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let start = 0; start < bytes.length; start += BASE64_CHUNK) {
    const end = Math.min(bytes.length, start + BASE64_CHUNK)
    parts.push(btoa(binaryStringOf(bytes, start, end)))
  }
  return parts.join('')
}

export function previewSrcOfBytes(bytes: Uint8Array, mime: string): string | undefined {
  if (!mime.startsWith('image/')) return undefined
  try {
    return URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }))
  } catch {
    return undefined
  }
}

export function fileUriToPath(uri: string): string | null {
  if (!/^file:/i.test(uri)) return null
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return null
  }
  if (url.protocol !== 'file:') return null
  let path: string
  try {
    path = decodeURIComponent(url.pathname)
  } catch {
    path = url.pathname
  }
  if (url.hostname !== '' && url.hostname !== 'localhost') return `//${url.hostname}${path}`
  if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1)
  return path === '' || path === '/' ? null : path
}

export function serializeDraftAttachments(
  drafts: ReadonlyMap<string, readonly DraftAttachmentView[]>,
): Record<string, readonly DraftAttachmentView[]> {
  const out: Record<string, readonly DraftAttachmentView[]> = {}
  for (const [key, list] of drafts) {
    if (list.length === 0) continue
    out[key] = list.map((attachment) => {
      const { previewData: _previewData, ...metadata } = attachment
      return metadata
    })
  }
  return out
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function attachmentOf(value: unknown): DraftAttachmentView | null {
  if (!isRecord(value)) return null
  const { id, name, mime, size, kind, previewUrl, sha256 } = value
  if (typeof id !== 'string' || id === '' || typeof name !== 'string' || name === '') return null
  if (typeof mime !== 'string' || typeof size !== 'number' || !Number.isFinite(size) || size < 0) return null
  if (kind !== 'image' && kind !== 'file') return null
  if (previewUrl !== null && typeof previewUrl !== 'string') return null
  return {
    id,
    name,
    mime,
    size,
    kind,
    previewUrl,
    ...(typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256) ? { sha256 } : {}),
  }
}

export function parseDraftAttachments(value: unknown): Map<string, readonly DraftAttachmentView[]> {
  const out = new Map<string, readonly DraftAttachmentView[]>()
  if (!isRecord(value)) return out
  for (const [key, items] of Object.entries(value)) {
    if (!Array.isArray(items)) continue
    const list: DraftAttachmentView[] = []
    for (const item of items) {
      const attachment = attachmentOf(item)
      if (attachment !== null) list.push(attachment)
    }
    if (list.length > 0) out.set(key, list)
  }
  return out
}

export function collectDraftAttachmentIds(drafts: ReadonlyMap<string, readonly DraftAttachmentView[]>): string[] {
  const seen = new Set<string>()
  const ids: string[] = []
  for (const list of drafts.values()) {
    for (const attachment of list) {
      if (seen.has(attachment.id)) continue
      seen.add(attachment.id)
      ids.push(attachment.id)
    }
  }
  return ids
}

export function dropMissingDraftAttachments(
  byThread: readonly { readonly key: string; readonly attachments: readonly DraftAttachmentView[] }[],
  missing: readonly string[],
): Map<string, readonly DraftAttachmentView[]> {
  const gone = new Set(missing)
  const out = new Map<string, readonly DraftAttachmentView[]>()
  for (const entry of byThread) {
    const kept = entry.attachments.filter((attachment) => !gone.has(attachment.id))
    if (kept.length > 0) out.set(entry.key, kept)
  }
  return out
}

export async function hydrateDraftAttachmentPreviews(
  drafts: ReadonlyMap<string, readonly DraftAttachmentView[]>,
  read: (attachment: DraftAttachmentView) => Promise<string | undefined>,
): Promise<ReadonlyMap<string, readonly DraftAttachmentView[]>> {
  let changed = false
  const next = new Map<string, readonly DraftAttachmentView[]>()
  for (const [key, list] of drafts) {
    const patched: DraftAttachmentView[] = []
    for (const attachment of list) {
      if (attachment.kind === 'image' && attachment.previewData === undefined && attachment.sha256 !== undefined) {
        const previewData = await read(attachment)
        if (previewData !== undefined) {
          patched.push({ ...attachment, previewData })
          changed = true
          continue
        }
      }
      patched.push(attachment)
    }
    next.set(key, patched)
  }
  return changed ? next : drafts
}
