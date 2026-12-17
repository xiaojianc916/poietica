import type { AttachmentId } from './ids'

export interface AttachmentSource {
  readonly kind: 'blob'
  readonly sha256: string
}

export interface TranscriptAttachment {
  readonly attachmentId: AttachmentId
  readonly mediaType: string
  readonly name?: string
  readonly size?: number
  readonly source?: AttachmentSource
  readonly placeholder?: string
}
