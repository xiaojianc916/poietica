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

export function commandNameOf(text: string): string | null {
  const line = text.trimStart()
  if (!line.startsWith('/')) return null
  const body = line.slice(1)
  const end = body.search(/[\s:]/)
  const name = end === -1 ? body : body.slice(0, end)
  return name === '' ? null : name
}

export function commandArgsOf(text: string): string {
  const line = text.trimStart()
  if (!line.startsWith('/')) return ''
  return line
    .slice(1)
    .replace(/^[^\s:]+:?/, '')
    .trim()
}

export function findCommand<T extends { readonly name: string; readonly aliases: readonly string[] }>(
  list: readonly T[],
  name: string,
): T | null {
  return list.find((command) => command.name === name || command.aliases.includes(name)) ?? null
}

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

export function rankCommands<T extends ComposerCommand>(list: readonly T[], query: string): readonly T[] {
  const wanted = query.toLowerCase()
  if (wanted === '') return list
  return list
    .map((command, at) => ({ at, command, rank: matchRankOf(command, wanted) }))
    .filter((entry): entry is { at: number; command: T; rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((entry) => entry.command)
}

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
