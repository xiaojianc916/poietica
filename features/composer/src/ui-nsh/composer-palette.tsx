import { color, Icon } from '@poietica/design-system/nsh'
import { Scroll, Text, View } from 'nsh'
import type { SessionConfigControl } from './controls'
import type { PaletteGroup, PaletteRow } from './palette-model'

/*
 * 加号面板：贴着输入卡上沿、与卡同宽、向上展开。几何照 DOM 版 composer-palette.css：
 *
 *   面板   12 圆角、1px cp-menu-edge 边、实色面板底（浅 ui-popover / 深 cp-menu-face）、无影
 *   组     4 内边距；组与组之间一条 cp-menu-line 发丝线
 *   组头   2/8/4、12 号字、cp-ink-subtle
 *   行     28 高、8/8、8 圆角、13 号字、图标 16、悬停 composer-palette-hover
 *   行尾   参数提示 / 快捷键 / 勾，12 号字 cp-ink-subtle
 *
 * 面板内容由调用方给的分组决定：本组件只画「添加 / 模式 / 技能 / MCP」四类行的形状。
 */

export type { PaletteGroup, PaletteRow, PaletteSlashAction } from './palette-model'

/** 从控件表造「模式」组：计划、目标（`purpose === 'mode'` 那两格）。 */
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
        icon: control.id === 'goal' ? 'Goal' : 'Siren',
        label: control.label,
        ...(choice?.detail === undefined ? {} : { detail: choice.detail }),
        checked: on,
      }
    }),
  }
}

/** 技能与 MCP 名册：nsh 侧的轻形状（不 import extensions 的会话类，避开 @types/node）。 */
export interface PaletteSkill {
  readonly name: string
  readonly description: string
}

export interface PaletteMcpServer {
  readonly name: string
  readonly detail: string
}

/** 「技能」组：点一行把技能写进草稿（原版是插一枚记号，nsh 侧以 `@技能名` 文本落草稿）。 */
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

/** 「MCP」组：状态说人话（已连接 / 连接中 / 未连接 / 起不来）。 */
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

/*
 * nsh 没有「贴着触发器的自由浮层 + 列表」这一档组合比 Menu 更合适的：加号面板既不是菜单也不是
 * 弹窗（它带组头、带说明、贴着卡片长出来）。这里用一层绝对定位的卡 + 逐行可点的 View 画。
 *
 * 开合由调用方的 `<If when={open}>` 绑定（写在 Composer 里），这一层只画开着的面板 ——
 * `open` 仍收着是为了组件自身可以直白地表达「关着就什么都不画」。
 */
export function ComposerPalette(props: ComposerPaletteProps) {
  if (!props.open || groupsOf(props.groups).length === 0) return null

  return (
    <View
      testID="composer-palette"
      role="listbox"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 8,
        zIndex: 40,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: color('cp-menu-edge'),
        backgroundColor: color('popover'),
        overflow: 'hidden',
      }}
    >
      {/* 上限 290（DOM 版 max-block-size: min(290px, 100vh - 96px)）：面板自己滚，卡的圆角与边线钉着不动。 */}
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
        borderTopColor: color('cp-menu-line'),
      }}
    >
      <Text
        style={{
          paddingVertical: 2,
          paddingHorizontal: 8,
          fontSize: 12,
          lineHeight: 16,
          color: color('cp-ink-subtle'),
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
  const textColor = (): string => (row().disabled === true ? color('cp-ink-subtle') : color('cp-ink'))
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
      hoverStyle={{ backgroundColor: color('menu-hover') }}
      style={{
        height: 28,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 8,
        borderRadius: 8,
        backgroundColor: props.props.highlightedId?.() === row().id ? color('menu-hover') : 'transparent',
      }}
    >
      {row().icon === undefined ? null : <Icon name={row().icon ?? 'Circle'} color={color('cp-ink-muted')} />}
      <Text style={{ flexShrink: 0, fontSize: 13, lineHeight: 18, color: textColor() }}>{row().label}</Text>
      {row().argument === undefined ? null : <PaletteMeta text={row().argument ?? ''} />}
      {row().detail === undefined ? null : <PaletteDetail text={row().detail ?? ''} />}
      <View style={{ flex: 1 }} />
      {row().hint === undefined ? null : <PaletteMeta text={row().hint ?? ''} />}
      {row().trail === undefined ? null : <PaletteMeta text={row().trail ?? ''} />}
      {row().checked === true ? <Icon name="Check" color={color('cp-ink')} /> : null}
    </View>
  )
}

function PaletteMeta(props: { readonly text: string }) {
  return (
    <Text style={{ flexShrink: 0, fontSize: 12, lineHeight: 18, color: color('cp-ink-subtle') }}>{props.text}</Text>
  )
}

function PaletteDetail(props: { readonly text: string }) {
  return (
    <Text
      style={{
        flex: 1,
        minWidth: 0,
        fontSize: 12,
        lineHeight: 18,
        numberOfLines: 1,
        color: color('cp-ink-subtle'),
      }}
    >
      {props.text}
    </Text>
  )
}
