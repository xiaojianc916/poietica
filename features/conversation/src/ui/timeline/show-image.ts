import type { ToolRow } from './model'

export interface ShowImageRef {
  readonly attachmentId: string
  readonly name: string
  readonly mime: string
  readonly width?: number
  readonly height?: number
  readonly caption?: string
}

function fieldOf(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : undefined
}

function captionOf(value: unknown): string | undefined {
  const caption = typeof value === 'string' ? value.trim() : ''
  return caption === '' ? undefined : caption
}

export function showImageRefOf(row: ToolRow): ShowImageRef | undefined {
  if (row.name !== 'show_image' || row.state !== 'done') return undefined
  const details = fieldOf(row.output, 'details')
  if (fieldOf(details, 'kind') !== 'image') return undefined
  const attachmentId = textOf(fieldOf(details, 'attachmentId'))
  const name = textOf(fieldOf(details, 'name'))
  const mime = textOf(fieldOf(details, 'mime'))
  if (attachmentId === undefined || name === undefined || mime === undefined) return undefined
  const width = positive(fieldOf(details, 'width'))
  const height = positive(fieldOf(details, 'height'))
  const caption = captionOf(fieldOf(details, 'caption'))
  return {
    attachmentId,
    name,
    mime,
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...(caption === undefined ? {} : { caption }),
  }
}
