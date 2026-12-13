import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { Button as BaseButton } from 'nsh/base'
import { shadow } from '../theme'
import { cn } from './cn'

/*
 * Button：设计系统 button.tsx 的 7 变体 × 5 尺寸。
 * 颜色走 nsh theme 令牌类；阴影不是 theme 值类型，用 shadow() 取双主题 CSS。
 */

export type ButtonVariant = 'default' | 'destructive' | 'dangerSoft' | 'outline' | 'secondary' | 'soft' | 'ghost'
export type ButtonSize = 'default' | 'xs' | 'sm' | 'lg' | 'icon'

const BASE =
  'flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50'

const VARIANT: Record<ButtonVariant, string> = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/90',
  destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
  dangerSoft: 'bg-destructive-soft text-destructive hover:bg-destructive-soft-hover',
  outline: 'border border-divider bg-background hover:bg-accent hover:text-accent-foreground',
  secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
  soft: 'bg-divider text-foreground hover:bg-divider/70',
  ghost: 'hover:bg-accent hover:text-accent-foreground',
}

const SIZE: Record<ButtonSize, string> = {
  default: 'h-9 px-4',
  xs: 'h-[26px] rounded-lg px-2.5 text-xs',
  sm: 'h-8 rounded-md px-3 text-xs',
  lg: 'h-10 rounded-md px-8',
  icon: 'h-9 w-9',
}

const SHADOWED = new Set<ButtonVariant>(['default', 'destructive', 'outline', 'secondary'])

export interface ButtonProps {
  variant?: ButtonVariant
  size?: ButtonSize
  class?: string
  style?: StyleProp<ViewStyle>
  disabled?: boolean
  selected?: boolean
  onPress?: () => void
  children?: JSX.Element
  accessibilityLabel?: string
  tooltip?: JSX.Element
  testID?: string
}

export function Button(props: ButtonProps) {
  const variant = props.variant ?? 'default'
  const style = SHADOWED.has(variant) ? [{ boxShadow: shadow('sm') }, props.style] : props.style
  return (
    <BaseButton
      class={cn(BASE, VARIANT[variant], SIZE[props.size ?? 'default'], props.class)}
      style={style}
      disabled={props.disabled}
      selected={props.selected}
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel}
      tooltip={props.tooltip}
      testID={props.testID}
    >
      {props.children}
    </BaseButton>
  )
}
