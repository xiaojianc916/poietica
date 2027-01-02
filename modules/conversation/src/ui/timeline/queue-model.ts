export interface QueueAttachmentView {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly kind: 'image' | 'file'
  readonly size: number
  readonly previewUrl: string | null
  readonly sha256?: string
  readonly previewData?: string
}

export interface QueueItemView {
  readonly id: string
  readonly text: string
  readonly deliverAs: 'steer' | 'followUp'
  readonly createdAt: number
  readonly attachments: readonly QueueAttachmentView[]
}

export interface WithdrawnMessage {
  readonly text: string
  readonly attachments: readonly QueueAttachmentView[]
}

export interface QueueRowImage {
  readonly id: string
  readonly name: string
  readonly previewData?: string
}

export interface QueueRow {
  readonly id: string
  readonly text: string
  readonly tier: '插话' | '排队'
  readonly deliverAs: 'steer' | 'followUp'
  readonly ordinal: number
  readonly last: boolean
  readonly images: readonly QueueRowImage[]
  readonly files: readonly string[]
  readonly caption: string | null
}

export function queueImages(attachments: readonly QueueAttachmentView[]): readonly QueueRowImage[] {
  return attachments.flatMap((attachment) =>
    attachment.kind === 'image' && attachment.previewUrl !== null && attachment.previewUrl !== ''
      ? [
          {
            id: attachment.id,
            name: attachment.name,
            ...(attachment.previewData === undefined ? {} : { previewData: attachment.previewData }),
          },
        ]
      : [],
  )
}

export function queueFiles(attachments: readonly QueueAttachmentView[]): readonly string[] {
  return attachments.flatMap((attachment) => (attachment.kind === 'file' ? [attachment.name] : []))
}

export function queueCaption(text: string, attachments: readonly QueueAttachmentView[]): string | null {
  if (text.trim() !== '') return null
  const images = attachments.filter((attachment) => attachment.kind === 'image').length
  const files = attachments.length - images
  const parts = [
    ...(images > 0 ? [`${String(images)}\u00A0张图片`] : []),
    ...(files > 0 ? [`${String(files)}\u00A0个文件`] : []),
  ]
  return parts.length > 0 ? parts.join('、') : '（空消息）'
}

export function queueRows(items: readonly QueueItemView[]): readonly QueueRow[] {
  const ordered = [
    ...items.filter((item) => item.deliverAs === 'steer').map((item) => ({ item, tier: '插话' as const })),
    ...items.filter((item) => item.deliverAs === 'followUp').map((item) => ({ item, tier: '排队' as const })),
  ]
  return ordered.map(({ item, tier }, index) => ({
    id: item.id,
    text: item.text,
    tier,
    deliverAs: item.deliverAs,
    images: queueImages(item.attachments),
    files: queueFiles(item.attachments),
    caption: queueCaption(item.text, item.attachments),
    ordinal: index + 1,
    last: index === ordered.length - 1,
  }))
}

export function nextLayer(
  current: 'steer' | 'followUp' | undefined,
  clicked: 'steer' | 'followUp',
): 'steer' | 'followUp' | null {
  if (current === undefined) return null
  const target = current === clicked ? 'followUp' : clicked
  return target === current ? null : target
}

export function queueView(rows: readonly QueueRow[], moving: QueueRow | undefined): readonly QueueRow[] {
  if (moving === undefined || rows.some((row) => row.text === moving.text)) return rows
  const at = Math.max(0, Math.min(moving.ordinal - 1, rows.length))
  const merged = [
    ...rows.slice(0, at),
    { ...moving, ordinal: at + 1 },
    ...rows.slice(at).map((row) => ({ ...row, ordinal: row.ordinal + 1 })),
  ]
  return merged.map((row, index) => ({ ...row, ordinal: index + 1, last: index === merged.length - 1 }))
}

export function withdrawnOf(item: QueueItemView): WithdrawnMessage {
  return { text: item.text, attachments: item.attachments }
}
