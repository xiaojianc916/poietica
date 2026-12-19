export const PROMPT_CHIP_NODE = 'promptChip'
export const CHIP_KIND_SKILL = 'skill'
export const CHIP_KIND_MCP = 'mcp'
export const CHIP_KIND_FILE = 'file'

export type PromptChipKind = typeof CHIP_KIND_SKILL | typeof CHIP_KIND_MCP | typeof CHIP_KIND_FILE

export interface PromptDocNode {
  readonly type?: string
  readonly attrs?: Record<string, unknown>
  readonly text?: string
  readonly content?: readonly PromptDocNode[]
}

export interface ComposerDraftRead {
  readonly text: string
  readonly skills: readonly string[]
  readonly mcp: readonly string[]
  readonly files: readonly string[]
}

export function chipAttrs(kind: PromptChipKind, id: string, name: string): Record<string, unknown> {
  return {
    kind,
    id,
    name,
    text: kind === CHIP_KIND_MCP ? `@mcp:${id}` : '',
  }
}

function chipNameOf(node: PromptDocNode): string | undefined {
  const name = node.attrs?.name
  return typeof name === 'string' ? name : undefined
}

function chipKindOf(node: PromptDocNode): PromptChipKind | undefined {
  if (node.type !== PROMPT_CHIP_NODE) return undefined
  const kind = node.attrs?.kind
  if (kind === CHIP_KIND_SKILL || kind === CHIP_KIND_MCP || kind === CHIP_KIND_FILE) return kind
  return undefined
}

export function hasPromptChip(node: PromptDocNode, kind: PromptChipKind, id: string): boolean {
  if (chipKindOf(node) === kind && node.attrs?.id === id) return true
  return (node.content ?? []).some((child) => hasPromptChip(child, kind, id))
}

function inlineText(node: PromptDocNode): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  const kind = chipKindOf(node)
  if (kind === CHIP_KIND_MCP) {
    const id = typeof node.attrs?.id === 'string' ? node.attrs.id : ''
    return `@mcp:${id}`
  }
  if (kind === CHIP_KIND_SKILL || kind === CHIP_KIND_FILE) return ''
  return (node.content ?? []).map(inlineText).join('')
}

interface ChipBuckets {
  readonly skill: Set<string>
  readonly mcp: Set<string>
  readonly file: Set<string>
}

function chipKeyOf(kind: PromptChipKind, node: PromptDocNode): string | undefined {
  const id = typeof node.attrs?.id === 'string' ? node.attrs.id : undefined
  const name = chipNameOf(node)
  if (kind === CHIP_KIND_SKILL) return name
  return id ?? name
}

function addChip(node: PromptDocNode, buckets: ChipBuckets): void {
  const kind = chipKindOf(node)
  if (kind === undefined) return
  const key = chipKeyOf(kind, node)
  if (key !== undefined) buckets[kind].add(key)
}

function collectChips(node: PromptDocNode, buckets: ChipBuckets): void {
  addChip(node, buckets)
  for (const child of node.content ?? []) collectChips(child, buckets)
}

export function readComposerDoc(doc: PromptDocNode): ComposerDraftRead {
  const blocks = doc.content ?? []
  const buckets: ChipBuckets = { skill: new Set(), mcp: new Set(), file: new Set() }
  collectChips(doc, buckets)
  const text = blocks.map(inlineText).join('\n\n')
  return { text, skills: [...buckets.skill], mcp: [...buckets.mcp], files: [...buckets.file] }
}

export function readComposerDraft(editor: { getJSON(): PromptDocNode }): ComposerDraftRead {
  return readComposerDoc(editor.getJSON())
}
