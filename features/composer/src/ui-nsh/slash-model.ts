/*
 * 斜杠命令的纯模型：命令形状、名字/参数切分、排序与选项过滤。
 * 口径逐字沿用旧 `packages/conversation-kit/src/model/commands.ts`，nsh 侧不引 runtime-protocol/zod。
 */

export type CommandGroupId =
  'conversation' | 'mode' | 'model' | 'workflow' | 'settings' | 'custom' | 'extension' | 'mcp'

export const COMMAND_GROUPS: readonly { readonly id: CommandGroupId; readonly heading: string }[] = [
  { id: 'conversation', heading: '对话' },
  { id: 'mode', heading: '模式' },
  { id: 'model', heading: '模型与推理' },
  { id: 'workflow', heading: '工作流' },
  { id: 'settings', heading: '设置' },
  { id: 'custom', heading: '自定义命令' },
  { id: 'extension', heading: '扩展命令' },
  { id: 'mcp', heading: 'MCP 提示词' },
]

export interface CommandChoice {
  readonly value: string
  readonly label: string
  readonly detail?: string | undefined
}

export type CommandInput =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'choice'
      readonly choices: readonly CommandChoice[]
      readonly current?: string | undefined
    }
  | { readonly kind: 'text'; readonly required: boolean; readonly placeholder: string }

export interface ComposerCommand {
  readonly name: string
  readonly aliases: readonly string[]
  readonly description: string
  readonly group: CommandGroupId
  readonly input: CommandInput
}

/** 一句话是不是在点名一条命令：只认行首 `/名字`（名字到空白或冒号为止）。 */
export function commandNameOf(text: string): string | null {
  const line = text.trimStart()
  if (!line.startsWith('/')) return null
  const body = line.slice(1)
  const end = body.search(/[\s:]/)
  const name = end === -1 ? body : body.slice(0, end)
  return name === '' ? null : name
}

/** 命令名之后的那一截（去掉首尾空白）；不是命令交回空串。 */
export function commandArgsOf(text: string): string {
  const line = text.trimStart()
  if (!line.startsWith('/')) return ''
  return line
    .slice(1)
    .replace(/^[^\s:]+:?/, '')
    .trim()
}

/** 按名字或别名在表里找一条。 */
export function findCommand<T extends { readonly name: string; readonly aliases: readonly string[] }>(
  list: readonly T[],
  name: string,
): T | null {
  return list.find((command) => command.name === name || command.aliases.includes(name)) ?? null
}

/**
 * 草稿此刻是哪一段斜杠输入：整份草稿只有一行、以 `/` 开头。`rest` 为 null = 还在敲名字（可以是空串）；
 * 不为 null = 名字之后已经敲了空格，`rest` 是空格之后的那一截（可以是空串）。不是斜杠输入交回 null。
 */
export function slashStateOf(text: string): { readonly name: string; readonly rest: string | null } | null {
  if (text.includes('\n')) return null
  const hit = /^\/(\S*)(?: ([\s\S]*))?$/.exec(text)
  if (hit === null) return null
  return { name: hit[1] ?? '', rest: hit[2] ?? null }
}

function matchRankOf(command: ComposerCommand, query: string): number | null {
  const name = command.name.toLowerCase()
  if (name === query) return 0
  if (name.startsWith(query)) return 1
  if (command.aliases.some((alias) => alias.toLowerCase().startsWith(query))) return 2
  if (name.includes(query)) return 3
  if (command.description.toLowerCase().includes(query)) return 4
  return null
}

/** 按草稿那一截挑出命令并排好：先按匹配档，同档保持表的次序；空串交回整张表。 */
export function rankCommands<T extends ComposerCommand>(list: readonly T[], query: string): readonly T[] {
  const wanted = query.toLowerCase()
  if (wanted === '') return list
  return list
    .map((command, at) => ({ at, command, rank: matchRankOf(command, wanted) }))
    .filter((entry): entry is { at: number; command: T; rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((entry) => entry.command)
}

/** 选项按敲的那一截过滤：原词或名字前缀优先，其次包含；空串交回全部。 */
export function rankChoices(choices: readonly CommandChoice[], query: string): readonly CommandChoice[] {
  const wanted = query.trim().toLowerCase()
  if (wanted === '') return choices
  const rankOf = (choice: CommandChoice): number | null => {
    const value = choice.value.toLowerCase()
    const label = choice.label.toLowerCase()
    if (value === wanted || label === wanted) return 0
    if (value.startsWith(wanted) || label.startsWith(wanted)) return 1
    if (value.includes(wanted) || label.includes(wanted)) return 2
    return null
  }
  return choices
    .map((choice, at) => ({ at, choice, rank: rankOf(choice) }))
    .filter((entry): entry is { at: number; choice: CommandChoice; rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((entry) => entry.choice)
}
