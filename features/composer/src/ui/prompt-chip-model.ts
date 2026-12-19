export const PROMPT_CHIP_NODE = 'promptChip'
export const CHIP_KIND_SKILL = 'skill'
export const CHIP_KIND_MCP = 'mcp'

export type PromptChipKind = typeof CHIP_KIND_SKILL | typeof CHIP_KIND_MCP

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
  if (kind === CHIP_KIND_SKILL || kind === CHIP_KIND_MCP) return kind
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
  if (kind === CHIP_KIND_SKILL) return ''
  return (node.content ?? []).map(inlineText).join('')
}

function collectChips(node: PromptDocNode, skills: Map<string, string>, mcp: Map<string, string>): void {
  const kind = chipKindOf(node)
  const name = chipNameOf(node)
  if (kind === CHIP_KIND_SKILL && name !== undefined) {
    if (!skills.has(name)) skills.set(name, name)
  } else if (kind === CHIP_KIND_MCP) {
    const id = typeof node.attrs?.id === 'string' ? node.attrs.id : name
    if (id !== undefined && !mcp.has(id)) mcp.set(id, name ?? id)
  }
  for (const child of node.content ?? []) collectChips(child, skills, mcp)
}

export function readComposerDoc(doc: PromptDocNode): ComposerDraftRead {
  const blocks = doc.content ?? []
  const skills = new Map<string, string>()
  const mcp = new Map<string, string>()
  collectChips(doc, skills, mcp)
  const text = blocks.map(inlineText).join('\n\n')
  return { text, skills: [...skills.keys()], mcp: [...mcp.keys()] }
}

export function readComposerDraft(editor: { getJSON(): PromptDocNode }): ComposerDraftRead {
  return readComposerDoc(editor.getJSON())
}
