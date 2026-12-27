import type { AttachmentJSON, UserRow } from './model'

export interface AttachmentView {
  readonly id: string
  readonly name: string
  readonly kind: 'image' | 'file'
  readonly previewData?: string
}

export function attachmentViewsOf(
  ids: readonly string[] | undefined,
  attachments: ReadonlyMap<string, AttachmentJSON>,
  previewOf: (sha256: string) => string | undefined,
): readonly AttachmentView[] {
  if (ids === undefined) return []
  const views: AttachmentView[] = []
  for (const id of ids) {
    const attachment = attachments.get(id)
    if (attachment === undefined) continue
    const kind = attachment.mediaType.startsWith('image/') ? 'image' : 'file'
    const sha256 = attachment.source?.sha256
    const previewData = kind === 'image' && sha256 !== undefined ? previewOf(sha256) : undefined
    views.push({
      id: attachment.attachmentId,
      name: attachment.name ?? '',
      kind,
      ...(previewData === undefined ? {} : { previewData }),
    })
  }
  return views
}

export function withAttachmentViews(row: UserRow, views: readonly AttachmentView[]): UserRow {
  if (views.length === 0) return row
  return {
    ...row,
    files: views
      .filter((attachment) => attachment.kind === 'file')
      .map((attachment) => ({ name: attachment.name, meta: '' })),
    images: views
      .filter((attachment) => attachment.kind === 'image')
      .map((attachment) => ({
        name: attachment.name,
        ...(attachment.previewData === undefined ? {} : { previewData: attachment.previewData }),
      })),
  }
}
