import type { Row, ToolRow, UserRow } from './model'

export interface InlineImageRef {
  readonly src: string
  readonly alt: string
}

export interface InlineImageRefs {
  readonly user: readonly (InlineImageRef | undefined)[]
  readonly sent: readonly InlineImageRef[]
}

const IMAGE_REF = /\$\$IMG([1-9][0-9]*)\$\$/g
const MARKDOWN_IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)/

function outputTextOf(output: unknown): string | null {
  if (typeof output === 'string') return output
  if (output === null || typeof output !== 'object') return null
  const content = Array.isArray(output) ? output : (output as { readonly content?: unknown }).content
  if (!Array.isArray(content)) return null
  const parts: string[] = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    const entry = block as { readonly type?: unknown; readonly text?: unknown }
    if (entry.type === 'text' && typeof entry.text === 'string') parts.push(entry.text)
  }
  return parts.length === 0 ? null : parts.join('\n')
}

function sentImageOf(row: ToolRow): InlineImageRef | undefined {
  if (row.name !== 'show_image' || row.state === 'error') return undefined
  const text = outputTextOf(row.output)
  if (text === null) return undefined
  const match = MARKDOWN_IMAGE.exec(text)
  if (match === null) return undefined
  const src = match[2]
  if (src === undefined) return undefined
  const alt = (match[1] ?? '').trim()
  return { src, alt: alt === '' ? '图片' : alt }
}

export function imageRefsOf(rows: readonly Row[]): InlineImageRefs {
  const user: (InlineImageRef | undefined)[] = []
  const sent: InlineImageRef[] = []
  for (const row of rows) {
    if (row.kind === 'user') {
      for (const image of (row as UserRow).images) {
        user.push(image.previewData === undefined ? undefined : { src: image.previewData, alt: image.name })
      }
      continue
    }
    if (row.kind !== 'tool') continue
    const sentImage = sentImageOf(row as ToolRow)
    if (sentImage !== undefined) sent.push(sentImage)
  }
  return { user, sent }
}

function imageRefAt(refs: InlineImageRefs, n: number): InlineImageRef | undefined {
  return n <= refs.user.length ? refs.user[n - 1] : refs.sent[n - refs.user.length - 1]
}

function altTextOf(alt: string): string {
  return alt.replace(/[[\]\r\n]+/g, ' ').trim()
}

export function rewriteInlineImageRefs(markdown: string, refs: InlineImageRefs): string {
  if (!markdown.includes('$$IMG')) return markdown
  return markdown.replace(IMAGE_REF, (token: string, digits: string) => {
    const image = imageRefAt(refs, Number(digits))
    if (image === undefined) return token
    return `![${altTextOf(image.alt)}](${image.src})`
  })
}
