import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { token } from 'nsh'
import { ContextMenu as BaseContextMenu, Menu as BaseMenu, MenuItem, MenuSeparator } from 'nsh/base'
import { cn } from './cn'

export interface AppMenuProps {
  trigger: JSX.Element
  children?: JSX.Element
  open?: boolean
  onOpenChange?: (event: { open: boolean; reason: string }) => void
  placement?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  offset?: number
  margin?: number
  closeOnPressOutside?: boolean
  popupStyle?: StyleProp<ViewStyle>
  popupClass?: string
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
      margin={props.margin}
      closeOnPressOutside={props.closeOnPressOutside}
      popupClass={cn('shadow-md dark:shadow-md-dark', props.popupClass)}
      testID={props.testID}
      popupStyle={[
        {
          padding: 4,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: token('menu-border'),
          backgroundColor: token('menu'),
          minWidth: 168,
        },
        props.popupStyle,
      ]}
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
  closeOnSelect?: boolean
  accessibilityDescription?: string
  role?: 'menuitem' | 'menuitemcheckbox' | 'menuitemradio'
  style?: StyleProp<ViewStyle>
  hoverStyle?: StyleProp<ViewStyle>
  spacing?: boolean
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
      closeOnSelect={props.closeOnSelect}
      accessibilityDescription={props.accessibilityDescription}
      role={props.role}
      testID={props.testID}
      class="text-sm"
      style={[
        {
          minHeight: 28,
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: token('radius-sm'),
          borderCurve: 'continuous',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          ...(props.spacing === false ? {} : { marginBottom: 1 }),
        },
        props.style,
      ]}
      hoverStyle={
        props.hoverStyle !== undefined
          ? props.hoverStyle
          : {
              backgroundColor: props.destructive ? token('destructive-soft') : token('menu-hover'),
            }
      }
    >
      {props.children}
    </MenuItem>
  )
}

export function AppMenuSeparator(props: { style?: StyleProp<ViewStyle> }) {
  return (
    <MenuSeparator
      style={[{ height: 0.5, backgroundColor: token('menu-border'), marginTop: 4, marginBottom: 6 }, props.style]}
    />
  )
}

export interface AppContextMenuProps {
  trigger: JSX.Element
  children?: JSX.Element
  open?: boolean | null
  onOpenChange?: (event: { open: boolean; reason: string }) => void
  offset?: number
  margin?: number
  disabled?: boolean
  closeOnPressOutside?: boolean
  popupClass?: string
  popupStyle?: StyleProp<ViewStyle>
  testID?: string
}

export function AppContextMenu(props: AppContextMenuProps) {
  return (
    <BaseContextMenu
      trigger={props.trigger}
      open={props.open}
      onOpenChange={(event) => props.onOpenChange?.(event)}
      offset={props.offset ?? 2}
      margin={props.margin}
      disabled={props.disabled}
      closeOnPressOutside={props.closeOnPressOutside}
      testID={props.testID}
      popupClass={cn('shadow-md dark:shadow-md-dark', props.popupClass)}
      popupStyle={[
        {
          padding: 4,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: token('menu-border'),
          backgroundColor: token('menu'),
          minWidth: 168,
        },
        props.popupStyle,
      ]}
    >
      {props.children}
    </BaseContextMenu>
  )
}
