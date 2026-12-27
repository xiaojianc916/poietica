import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { split } from 'nsh'
import { Checkbox as BaseCheckbox, type CheckboxProps as BaseCheckboxProps } from 'nsh/base'
import { cn } from './cn'

export interface CheckboxProps extends Omit<
  BaseCheckboxProps,
  'class' | 'style' | 'indicatorClass' | 'indicator' | 'children'
> {
  readonly class?: string
  readonly style?: StyleProp<ViewStyle>
  readonly indicatorClass?: string
  readonly indicator?: JSX.Element
  readonly children?: JSX.Element
}

export function Checkbox(props: CheckboxProps) {
  const [own, rest] = split(props, ['class', 'style', 'indicatorClass', 'indicator', 'children'])
  return (
    <BaseCheckbox
      {...rest}
      class={cn(
        'flex-row items-center gap-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        own.class,
      )}
      style={own.style}
      indicatorClass={own.indicatorClass}
      indicator={own.indicator}
    >
      {own.children}
    </BaseCheckbox>
  )
}
