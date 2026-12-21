import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { split } from 'nsh'
import { Button as BaseButton, type ButtonProps as BaseButtonProps } from 'nsh/base'
import { cn } from './cn'

export type ButtonVariant = 'default' | 'destructive' | 'dangerSoft' | 'outline' | 'secondary' | 'soft' | 'ghost'
export type ButtonSize = 'default' | 'xs' | 'sm' | 'lg' | 'icon'

const BASE =
  'flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 corner-squircle'

const VARIANT: Record<ButtonVariant, string> = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm dark:shadow-sm-dark',
  destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90 shadow-sm dark:shadow-sm-dark',
  dangerSoft: 'bg-destructive-soft text-destructive hover:bg-destructive-soft-hover',
  outline:
    'border border-divider bg-background hover:bg-accent hover:text-accent-foreground shadow-sm dark:shadow-sm-dark',
  secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80 shadow-sm dark:shadow-sm-dark',
  soft: 'bg-divider text-foreground hover:bg-divider/70',
  ghost: 'text-foreground hover:bg-accent hover:text-accent-foreground',
}

const SIZE: Record<ButtonSize, string> = {
  default: 'h-9 px-4',
  xs: 'h-[26px] rounded-md px-2.5 text-xs corner-squircle',
  sm: 'h-8 rounded-md px-3 text-xs corner-squircle',
  lg: 'h-10 rounded-md px-8 corner-squircle',
  icon: 'h-9 w-9',
}

export interface ButtonProps extends Omit<BaseButtonProps, 'class' | 'style'> {
  variant?: ButtonVariant
  size?: ButtonSize
  class?: string
  style?: StyleProp<ViewStyle>
}

export function Button(props: ButtonProps) {
  const [own, rest] = split(props, ['variant', 'size', 'class', 'style'])
  const variant = own.variant ?? 'default'
  return (
    <BaseButton
      {...rest}
      class={cn(BASE, VARIANT[variant], SIZE[own.size ?? 'default'], own.class)}
      style={own.style}
    />
  )
}

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'accessibilityLabel'> {
  readonly label: string
  readonly children: JSX.Element
}

export function IconButton(props: IconButtonProps) {
  const [own, rest] = split(props, ['label', 'variant', 'size', 'class', 'children'])
  return (
    <Button
      {...rest}
      variant={own.variant ?? 'ghost'}
      size={own.size ?? 'icon'}
      accessibilityLabel={own.label}
      class={cn('rounded-md focus-visible:ring-2 corner-squircle', own.class)}
    >
      {own.children}
    </Button>
  )
}
