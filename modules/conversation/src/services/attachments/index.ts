import { defineServiceToken } from '@poietica/core-kernel/services'

export { IMAGE_HEADER_BYTES, type ImageInfo, imageInfoOf } from './image-meta'

export interface ResolvedAttachment {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly kind: 'image' | 'file'
  readonly path: string
}
export interface DescribedAttachment {
  readonly id: string
  readonly sha256: string
  readonly name: string
  readonly mime: string
  readonly kind: 'image' | 'file'
  readonly size: number
  readonly previewUrl: string | null
}
export interface AttachmentsService {
  importPaths(paths: readonly string[]): Promise<readonly DescribedAttachment[]>
  resolve(ids: readonly string[]): readonly ResolvedAttachment[]
  describe(ids: readonly string[]): readonly DescribedAttachment[]
  retain(ids: readonly string[], ownerKey: string): void
  releaseOwner(ownerKey: string): void
  copyOwner(from: string, to: string): void
}
export const AttachmentsServiceToken = defineServiceToken<AttachmentsService>('attachments', 'AttachmentsService')
