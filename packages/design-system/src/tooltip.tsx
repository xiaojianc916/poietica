import { Text, token } from 'nsh'
import { Tooltip as BaseTooltip } from 'nsh/base'

export function Tooltip(props: { text: string; delay?: number }) {
  return (
    <BaseTooltip
      delay={props.delay ?? 450}
      placement="top"
      align="center"
      offset={4}
      style={{
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        paddingHorizontal: 12,
        paddingVertical: 6,
        backgroundColor: token('tooltip-surface'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('tooltip-ink') }}>{props.text}</Text>
    </BaseTooltip>
  )
}
