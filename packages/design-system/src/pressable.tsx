import type { JSX } from 'nsh'
import { split } from 'nsh'
import { Button as BaseButton, type ButtonProps as BaseButtonProps } from 'nsh/base'
import { cn } from './cn'

export type PressableProps = Omit<BaseButtonProps, 'role'>

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'

export function Pressable(props: PressableProps): JSX.Element {
  const [own, rest] = split(props, ['class', 'style', 'children'])
  return (
    <BaseButton {...rest} class={cn(FOCUS_RING, own.class)} style={own.style}>
      {own.children}
    </BaseButton>
  )
}
