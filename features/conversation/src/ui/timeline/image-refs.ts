import type { Row, UserRow } from './model'

export interface InlineImageRef {
  readonly src: string
  readonly alt: string
}

export type InlineImageRefs = readonly (InlineImageRef | undefined)[]

const IMAGE_REF = /\$\$IMG([1-9][0-9]*)\$\$/g

export function imageRefsOf(rows: readonly Row[]): InlineImageRefs {
  const refs: (InlineImageRef | undefined)[] = []
  for (const row of rows) {
    if (row.kind !== 'user') continue
    for (const image of (row as UserRow).images) {
      refs.push(image.previewData === undefined ? undefined : { src: image.previewData, alt: image.name })
    }
  }
  return refs
}

function altTextOf(alt: string): string {
  return alt.replace(/[[\]\r\n]+/g, ' ').trim()
}

export function rewriteInlineImageRefs(markdown: string, refs: InlineImageRefs): string {
  if (!markdown.includes('$$IMG')) return markdown
  return markdown.replace(IMAGE_REF, (token: string, digits: string) => {
    const image = refs[Number(digits) - 1]
    if (image === undefined) return token
    return `![${altTextOf(image.alt)}](${image.src})`
  })
}
