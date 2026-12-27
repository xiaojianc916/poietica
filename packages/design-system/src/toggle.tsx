import type { JSX } from 'nsh'
import { split } from 'nsh'
import { Toggle as BaseToggle, type ToggleProps as BaseToggleProps } from 'nsh/base'
import { cn } from './cn'

export interface ToggleProps extends Omit<BaseToggleProps, 'class'> {
  readonly class?: string
}

export function Toggle(props: ToggleProps): JSX.Element {
  const [own, rest] = split(props, ['class'])
  return (
    <BaseToggle
      {...rest}
      class={cn('focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring', own.class)}
    />
  )
}
