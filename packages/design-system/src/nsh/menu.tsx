import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { Menu as BaseMenu, MenuItem, MenuSeparator } from 'nsh/base'
import { color, shadow } from './theme'

/*
 * 菜单：popup 表面（8pt 圆角、1px 菜单线、实色菜单底、shadow md、4 内边距）
 * 与 28pt 行（6pt 圆角、14px 字、悬停 menu-hover）。行为全交给 nsh/base 的 Menu。
 *
 * popupStyle / popupClass 透传：输入卡那几个弹层（模型档位、批准方式、项目、分支、加号面板）
 * 在 DOM 版里各有自己的卡宽与圆角（--cp-model-panel-radius 16、composer-palette 12、
 * 项目/分支选择器 min 216），这些由调用点写，菜单本身只给通用的一副脸。
 */

export interface AppMenuProps {
  trigger: JSX.Element
  children?: JSX.Element
  open?: boolean
  onOpenChange?: (event: { open: boolean; reason: string }) => void
  placement?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  offset?: number
  /** 卡面加在通用那一副脸之上（覆盖圆角、内边距、宽度等）。 */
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
      popupClass={props.popupClass}
      testID={props.testID}
      popupStyle={[
        {
          padding: 4,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: color('menu-border'),
          backgroundColor: color('menu'),
          boxShadow: shadow('md'),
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
  /** 选完不收起（时刻那两列：选完继续微调）。 */
  closeOnSelect?: boolean
  style?: StyleProp<ViewStyle>
  /**
   * 行间那 2px（原版卡面 `gap-0.5`）。默认给；一张卡里的最后一行报 false，免得卡底多一条。
   *
   * 为什么不是卡面的 `gap`：nsh 的 Menu 弹层不认 popupStyle 上的 `gap`（实测行间恒为 0），
   * 那份呼吸只能落在行自己身上。
   */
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
      testID={props.testID}
      class="text-sm"
      style={[
        {
          minHeight: 28,
          paddingHorizontal: 8,
          paddingVertical: 4,
          /* 原版行是 `rounded-sm`（4）：6 在 28 高的行上显得更圆，与原版对不上。 */
          borderRadius: 4,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          ...(props.spacing === false ? {} : { marginBottom: 1 }),
        },
        props.style,
      ]}
      hoverStyle={{
        backgroundColor: props.destructive ? color('destructive-soft') : color('menu-hover'),
      }}
    >
      {props.children}
    </MenuItem>
  )
}

/*
 * 分隔线：0.5 高、横贯整卡（原版 `-mx-1` 抹掉卡面那 4px 内边距）。
 *
 * 上 4 / 下 6：原版是 `my-1`（4）；下方那 2 是卡面 `gap-0.5` 的一半 —— nsh 的 Menu 弹层不认
 * popupStyle 的 `gap`（实测行间恒为 0），那份呼吸由 `AppMenuItem` 的 marginBottom 补，
 * 而线两侧各要一份，所以下边多给 2。
 */
export function AppMenuSeparator(props: { style?: StyleProp<ViewStyle> }) {
  return (
    <MenuSeparator
      style={[{ height: 0.5, backgroundColor: color('menu-border'), marginTop: 4, marginBottom: 6 }, props.style]}
    />
  )
}
