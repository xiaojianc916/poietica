/* 草稿附件：从系统选择器拿到的字节 → Core 的 attachments.importData 需要的 base64；纯函数，Bun 可测。 */
export const MAX_DRAFT_ATTACHMENT_BYTES = 50 * 1024 * 1024

export interface DraftAttachmentView {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly kind: 'image' | 'file'
  readonly previewUrl: string | null
  /** 图片的本地 data URL 预览（仅小图生成；Core 不返回这一项，是输入卡托盘用的本地字段）。 */
  readonly previewData?: string
  /** Core 附件内容的 sha256（历史/草稿图片重开时按它从附件库读 blob 重建缩略图）。 */
  readonly sha256?: string
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function encodeTriplet(bytes: Uint8Array, i: number, end: number): string {
  const a = bytes[i] ?? 0
  const b = i + 1 < end ? (bytes[i + 1] ?? 0) : 0
  const c = i + 2 < end ? (bytes[i + 2] ?? 0) : 0
  const triplet = (a << 16) | (b << 8) | c
  const third = i + 1 < end ? ALPHABET[(triplet >> 6) & 63] : '='
  const fourth = i + 2 < end ? ALPHABET[triplet & 63] : '='
  return `${ALPHABET[(triplet >> 18) & 63] ?? ''}${ALPHABET[(triplet >> 12) & 63] ?? ''}${third ?? ''}${fourth ?? ''}`
}

/** 按 3 字节一组编码；每 12 KB 拼成一个中间串再汇合，避免逐字符拼接在 QuickJS 里退化成平方复杂度。 */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = []
  const groupBytes = 3 * 4096
  for (let offset = 0; offset < bytes.length; offset += groupBytes) {
    const end = Math.min(bytes.length, offset + groupBytes)
    let chunk = ''
    for (let i = offset; i < end; i += 3) {
      chunk += encodeTriplet(bytes, i, end)
    }
    chunks.push(chunk)
  }
  return chunks.join('')
}

/** 拖放进来的本地文件 URI（file:///C:/…）→ Core 可读的本地路径；非 file URI 或空路径返回 null。 */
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

/** 持久化进 Host uiState 的草稿附件形状：去掉只对本进程画面有意义的 previewData（base64 太大且重启后由 Core id 重新取名）。 */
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

/** uiState 回读：坏条目逐项丢弃，不让一份损坏的草稿挡住启动或把无效 id 发给 Core。 */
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

/** 所有草稿附件 id 的并集（跨入口页/线程，去重保持首次出现顺序）：给 Core setOwnerRefs 整体登记。 */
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

/** 去掉 Core 报为 missing 的附件（从 [threadId, attachments] 行数组里重建列表）。 */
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

/** 回读后给「没有 previewData 但带 sha256」的图片附件补本地预览（reader 由外壳按 sha256 读 Core 附件 blob）；没变化返回原 map。 */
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
