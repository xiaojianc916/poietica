import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { Menu as BaseMenu, MenuItem, MenuSeparator } from 'nsh/base'
import { color, shadow } from '../theme'

/*
 * 菜单：popup 表面（8pt 圆角、1px 菜单线、实色菜单底、shadow md、4 内边距）
 * 与 28pt 行（6pt 圆角、14px 字、悬停 menu-hover）。行为全交给 nsh/base 的 Menu。
 */

export interface AppMenuProps {
  trigger: JSX.Element
  children?: JSX.Element
  open?: boolean
  onOpenChange?: (event: { open: boolean; reason: string }) => void
  placement?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  offset?: number
  testID?: string
}

export function AppMenu(props: AppMenuProps) {
  return (
    <BaseMenu
      trigger={props.trigger}
      open={props.open}
      onOpenChange={(event) => props.onOpenChange?.(event)}
      placement={props.placement ?? 'bottom'}
      align={props.align ?? 'start'}
      offset={props.offset ?? 4}
      testID={props.testID}
      popupStyle={{
        padding: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: color('menu-border'),
        backgroundColor: color('menu'),
        boxShadow: shadow('md'),
        minWidth: 168,
      }}
    >
      {props.children}
    </BaseMenu>
  )
}

export interface AppMenuItemProps {
  children?: JSX.Element
  onSelect?: () => void
  disabled?: boolean
  destructive?: boolean
  checked?: boolean | null
  checkedStyle?: StyleProp<ViewStyle>
  testID?: string
}

export function AppMenuItem(props: AppMenuItemProps) {
  return (
    <MenuItem
      onSelect={props.onSelect}
      disabled={props.disabled}
      destructive={props.destructive}
      checked={props.checked}
      checkedStyle={props.checkedStyle}
      testID={props.testID}
      class="text-sm"
      style={{
        minHeight: 28,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      }}
      hoverStyle={{
        backgroundColor: props.destructive ? color('destructive-soft') : color('menu-hover'),
      }}
    >
      {props.children}
    </MenuItem>
  )
}

export function AppMenuSeparator() {
  return <MenuSeparator style={{ height: 0.5, backgroundColor: color('menu-border'), marginVertical: 4 }} />
}
