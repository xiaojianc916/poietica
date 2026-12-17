import type { PaletteGroup, PaletteRow } from './palette-model'
import {
  COMMAND_GROUPS,
  type CommandChoice,
  type ComposerCommand,
  findCommand,
  rankChoices,
  rankCommands,
  slashStateOf,
} from './slash-model'

const NO_GROUPS: readonly PaletteGroup[] = []

function headingOf(command: ComposerCommand): string {
  return command.description === '' ? `/${command.name}` : `/${command.name} · ${command.description}`
}

function trailOf(command: ComposerCommand): string | undefined {
  if (command.input.kind !== 'choice') return undefined
  const { choices, current } = command.input
  const label = choices.find((entry) => entry.value === current)?.label
  return label === undefined ? '›' : `${label} ›`
}

function commandRow(command: ComposerCommand): PaletteRow {
  const name = `/${command.name}`
  const next = command.input.kind === 'choice' || (command.input.kind === 'text' && command.input.required)
  const trail = trailOf(command)
  return {
    id: `slash:${command.group}:${command.name}`,
    label: name,
    ...(command.description === '' ? {} : { detail: command.description }),
    ...(trail === undefined ? {} : { trail }),
    slash: { fill: next ? `${name} ` : name, submit: !next, tab: `${name} ` },
  }
}

function choiceRow(command: ComposerCommand, entry: CommandChoice, current: string | undefined): PaletteRow {
  const text = `/${command.name} ${entry.value}`
  return {
    id: `slash:${command.name}:${entry.value}`,
    label: entry.label,
    ...(entry.detail === undefined ? {} : { detail: entry.detail }),
    ...(entry.value === current ? { checked: true } : {}),
    slash: { fill: text, submit: true, tab: text },
  }
}

function argumentRow(command: ComposerCommand, rest: string, required: boolean, placeholder: string): PaletteRow {
  const text = `/${command.name} ${rest}`.trimEnd()
  const empty = rest.trim() === ''
  return {
    id: `slash:${command.name}:argument`,
    label: `/${command.name}`,
    argument: empty ? placeholder : rest.trim(),
    hint: empty && required ? '先写参数' : '回车执行',
    ...(empty && required ? { disabled: true } : {}),
    slash: { fill: text, submit: true, tab: `${text} ` },
  }
}

function argumentGroups(command: ComposerCommand, rest: string): readonly PaletteGroup[] {
  const { input } = command
  if (input.kind === 'none') return NO_GROUPS
  if (input.kind === 'text') {
    return [
      {
        id: `slash:${command.name}`,
        heading: headingOf(command),
        rows: [argumentRow(command, rest, input.required, input.placeholder)],
      },
    ]
  }
  const rows = rankChoices(input.choices, rest).map((entry) => choiceRow(command, entry, input.current))
  return rows.length === 0 ? NO_GROUPS : [{ id: `slash:${command.name}`, heading: headingOf(command), rows }]
}

export function slashPaletteGroups(commands: readonly ComposerCommand[], text: string): readonly PaletteGroup[] {
  const state = slashStateOf(text)
  if (state === null) return NO_GROUPS
  if (state.rest !== null) {
    const command = findCommand(commands, state.name)
    return command === null ? NO_GROUPS : argumentGroups(command, state.rest)
  }
  const ranked = rankCommands(commands, state.name)
  const groups = COMMAND_GROUPS.map((group) => ({
    group,
    members: ranked.filter((command) => command.group === group.id),
  })).filter((entry) => entry.members.length > 0)

  if (state.name !== '') {
    const firstAt = (members: readonly ComposerCommand[]): number => {
      const [first] = members
      return first === undefined ? ranked.length : ranked.indexOf(first)
    }
    groups.sort((a, b) => firstAt(a.members) - firstAt(b.members))
  }

  return groups.map(({ group, members }) => ({
    id: `slash:${group.id}`,
    heading: group.heading,
    rows: members.map(commandRow),
  }))
}
