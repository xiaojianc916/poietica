/*
 * 输入卡正文里的技能 / MCP 记号（照 DOM 版 `prompt-chip.tsx` 的节点语义）：
 * 文档树读取与去重判据都在这一份纯函数里，不 import nsh，Bun 单测直接跑；
 * nsh 的富文本扩展与节点视图在 `prompt-chip.tsx` 里套用这些形状。
 * 记号规则：技能只进提交载荷的 skills 字段、正文里不留字；MCP 记号在正文里保留 `@mcp:<id>`。
 */

export const PROMPT_CHIP_NODE = 'promptChip'
export const CHIP_KIND_SKILL = 'skill'
export const CHIP_KIND_MCP = 'mcp'

export type PromptChipKind = typeof CHIP_KIND_SKILL | typeof CHIP_KIND_MCP

/** 与 nsh `RichNodeJSON` 结构相容的最小文档节点形状（纯函数只读这几格）。 */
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

/**
 * 从文档树读出提交要的两份事实：正文（与 DOM 版 `$getRoot().getTextContent()` 同口径：
 * 段落之间空一行、硬换行保留、技能记号为空白、MCP 记号为 `@mcp:<id>`）与技能 / MCP 名单。
 */
export function readComposerDoc(doc: PromptDocNode): ComposerDraftRead {
  const blocks = doc.content ?? []
  const skills = new Map<string, string>()
  const mcp = new Map<string, string>()
  collectChips(doc, skills, mcp)
  const text = blocks.map(inlineText).join('\n\n')
  return { text, skills: [...skills.keys()], mcp: [...mcp.keys()] }
}

/** 编辑器会话只露 `getJSON()` 这一格，纯读；不发命令。 */
export function readComposerDraft(editor: { getJSON(): PromptDocNode }): ComposerDraftRead {
  return readComposerDoc(editor.getJSON())
}
