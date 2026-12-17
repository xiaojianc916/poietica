import { Text } from 'nsh'
import { Tooltip as BaseTooltip } from 'nsh/base'
import { color, points } from './theme'

export function Hint(props: { text: string; delay?: number }) {
  return (
    <BaseTooltip
      delay={props.delay ?? 450}
      placement="top"
      align="center"
      offset={4}
      style={{
        borderRadius: points('radius-md'),
        paddingHorizontal: 12,
        paddingVertical: 6,
        backgroundColor: color('tooltip-surface'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, color: color('tooltip-ink') }}>{props.text}</Text>
    </BaseTooltip>
  )
}
