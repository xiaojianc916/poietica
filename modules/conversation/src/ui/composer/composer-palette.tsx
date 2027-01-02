import { Icon } from '@poietica/ui/controls'
import { Scroll, Text, token, View } from 'nsh'
import type { SessionConfigControl } from './controls'
import type { PaletteGroup, PaletteRow } from './palette-model'

export type { PaletteGroup, PaletteRow, PaletteSlashAction } from './palette-model'

export function modeGroup(controls: readonly SessionConfigControl[]): PaletteGroup | undefined {
  const modes = controls.filter((control) => control.purpose === 'mode')
  if (modes.length === 0) return undefined
  return {
    id: 'modes',
    heading: '模式',
    rows: modes.map((control) => {
      const on = control.current === 'on'
      const choice = control.choices.find((candidate) => candidate.value === 'on')
      return {
        id: control.id,
        icon: control.id === 'goal' ? 'Dartboard' : 'Siren',
        label: control.label,
        ...(choice?.detail === undefined ? {} : { detail: choice.detail }),
        checked: on,
      }
    }),
  }
}

export interface PaletteSkill {
  readonly name: string
  readonly description: string
}

export interface PaletteMcpServer {
  readonly name: string
  readonly detail: string
}

export function skillsGroup(skills: readonly PaletteSkill[]): PaletteGroup | undefined {
  if (skills.length === 0) return undefined
  return {
    id: 'skills',
    heading: '技能',
    rows: skills.map((skill) => ({
      id: `skill:${skill.name}`,
      icon: 'Zap',
      label: skill.name,
      ...(skill.description === '' ? {} : { detail: skill.description }),
    })),
  }
}

export function mcpGroup(servers: readonly PaletteMcpServer[]): PaletteGroup | undefined {
  if (servers.length === 0) return undefined
  return {
    id: 'mcp',
    heading: 'MCP',
    rows: servers.map((server) => ({
      id: `mcp:${server.name}`,
      icon: 'Plug',
      label: server.name,
      detail: server.detail,
    })),
  }
}

export interface ComposerPaletteProps {
  readonly open: boolean
  readonly groups: readonly PaletteGroup[] | (() => readonly PaletteGroup[])
  readonly highlightedId?: () => string | undefined
  readonly onPick: (row: PaletteRow) => void
  readonly onClose: () => void
}

function groupsOf(groups: ComposerPaletteProps['groups']): readonly PaletteGroup[] {
  return typeof groups === 'function' ? groups() : groups
}

export function ComposerPalette(props: ComposerPaletteProps) {
  if (!props.open || groupsOf(props.groups).length === 0) return null

  return (
    <View
      testID="composer-palette"
      role="listbox"
      style={{
        width: '100%',
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: token('cp-menu-edge'),
        backgroundColor: token('popover'),
        overflow: 'hidden',
      }}
    >
      <Scroll style={{ maxHeight: 290 }}>{groupsView(props)}</Scroll>
    </View>
  )
}

function groupsView(props: ComposerPaletteProps) {
  return (
    <Each of={groupsOf(props.groups)} key={(group) => group.id}>
      {(group) => (
        <PaletteGroupItem group={group} first={() => group().id === groupsOf(props.groups)[0]?.id} props={props} />
      )}
    </Each>
  )
}

function PaletteGroupItem(props: {
  readonly group: () => PaletteGroup
  readonly first: () => boolean
  readonly props: ComposerPaletteProps
}) {
  const group = props.group
  return (
    <View
      style={{
        padding: 4,
        borderTopWidth: props.first() ? 0 : 1,
        borderTopColor: token('cp-menu-line'),
      }}
    >
      <Text
        style={{
          paddingVertical: 2,
          paddingHorizontal: 8,
          fontSize: 12,
          lineHeight: 16,
          color: token('cp-ink-subtle'),
        }}
      >
        {group().heading}
      </Text>
      <Each of={group().rows} key={(row) => row.id}>
        {(row) => <PaletteRowItem row={row} props={props.props} />}
      </Each>
    </View>
  )
}

function PaletteRowItem(props: { readonly row: () => PaletteRow; readonly props: ComposerPaletteProps }) {
  const row = props.row
  const textColor = (): string => (row().disabled === true ? token('cp-ink-subtle') : token('foreground'))
  return (
    <View
      testID={`palette-row-${row().id.split(':').join('-')}`}
      role="option"
      accessibilityLabel={row().label}
      accessibilityState={{ selected: row().checked === true, disabled: row().disabled === true }}
      onPress={() => {
        if (row().disabled === true) return
        props.props.onPick(row())
      }}
      hoverStyle={{ backgroundColor: token('menu-hover') }}
      style={{
        height: 28,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 8,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: props.props.highlightedId?.() === row().id ? token('menu-hover') : 'transparent',
      }}
    >
      {row().icon === undefined ? null : <Icon name={row().icon ?? 'Circle'} color={token('muted-foreground')} />}
      <Text style={{ flexShrink: 0, fontSize: 13, lineHeight: 18, color: textColor() }}>{row().label}</Text>
      {row().argument === undefined ? null : <PaletteMeta text={row().argument ?? ''} />}
      {row().detail === undefined ? null : <PaletteDetail text={row().detail ?? ''} />}
      <View style={{ flex: 1 }} />
      {row().hint === undefined ? null : <PaletteMeta text={row().hint ?? ''} />}
      {row().trail === undefined ? null : <PaletteMeta text={row().trail ?? ''} />}
      {row().checked === true ? <Icon name="Check" color={token('foreground')} /> : null}
    </View>
  )
}

function PaletteMeta(props: { readonly text: string }) {
  return (
    <Text style={{ flexShrink: 0, fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle') }}>{props.text}</Text>
  )
}

function PaletteDetail(props: { readonly text: string }) {
  return (
    <Text
      style={{
        flexShrink: 1,
        minWidth: 0,
        fontSize: 12,
        lineHeight: 18,
        numberOfLines: 1,
        color: token('cp-ink-subtle'),
      }}
    >
      {props.text}
    </Text>
  )
}
