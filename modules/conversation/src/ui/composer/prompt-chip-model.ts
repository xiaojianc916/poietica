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

export interface PromptDocJSON {
  type: string
  attrs?: PromptDocNode['attrs']
  content?: PromptDocJSON[]
  text?: string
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

/** 读取草稿所需的编辑器能力；正文取编辑器自己的纯文本序列化，与 `setContent(text, 'text')` 互逆。 */
export interface ComposerEditorRead {
  getJSON(): PromptDocNode
  getText(): string
}

export function readComposerDraft(editor: ComposerEditorRead): ComposerDraftRead {
  const buckets: ChipBuckets = { skill: new Set(), mcp: new Set(), file: new Set() }
  collectChips(editor.getJSON(), buckets)
  return {
    text: editor.getText(),
    skills: [...buckets.skill],
    mcp: [...buckets.mcp],
    files: [...buckets.file],
  }
}

const MCP_MENTION_SOURCE = '(^|\\s)@mcp:([A-Za-z0-9._-]+)'
const MCP_MENTION_ANY = new RegExp(MCP_MENTION_SOURCE)
const MCP_MENTION_ALL = new RegExp(MCP_MENTION_SOURCE, 'g')

export function hasMcpMention(text: string): boolean {
  return MCP_MENTION_ANY.test(text)
}

function promptNodesOf(line: string): PromptDocJSON[] {
  const nodes: PromptDocJSON[] = []
  let cursor = 0
  for (const match of line.matchAll(MCP_MENTION_ALL)) {
    const start = (match.index ?? 0) + (match[1] ?? '').length
    const id = match[2] ?? ''
    if (start > cursor) nodes.push({ type: 'text', text: line.slice(cursor, start) })
    nodes.push({ type: PROMPT_CHIP_NODE, attrs: chipAttrs(CHIP_KIND_MCP, id, id) })
    cursor = start + `@mcp:${id}`.length
  }
  if (cursor < line.length) nodes.push({ type: 'text', text: line.slice(cursor) })
  return nodes
}

export function promptDocOf(text: string, skills: readonly string[]): PromptDocJSON {
  const leading: PromptDocJSON[] = []
  for (const name of skills) {
    leading.push({ type: PROMPT_CHIP_NODE, attrs: chipAttrs(CHIP_KIND_SKILL, name, name) })
    leading.push({ type: 'text', text: ' ' })
  }
  const paragraphs = text.split('\n').map((line, index): PromptDocJSON => {
    const content: PromptDocJSON[] = index === 0 ? [...leading] : []
    content.push(...promptNodesOf(line))
    return content.length === 0 ? { type: 'paragraph' } : { type: 'paragraph', content }
  })
  return { type: 'doc', content: paragraphs }
}
