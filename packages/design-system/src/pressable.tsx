import type { JSX } from 'nsh'
import { split } from 'nsh'
import { Button as BaseButton, type ButtonProps as BaseButtonProps } from 'nsh/base'

export type PressableProps = Omit<BaseButtonProps, 'role'>

export function Pressable(props: PressableProps): JSX.Element {
  const [own, rest] = split(props, ['class', 'style', 'children'])
  return (
    <BaseButton {...rest} class={own.class} style={own.style}>
      {own.children}
    </BaseButton>
  )
}
