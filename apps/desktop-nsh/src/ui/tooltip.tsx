import { Text } from 'nsh'
import { Tooltip as BaseTooltip } from 'nsh/base'
import { color, points } from '../theme'

/*
 * 提示气泡：设计系统 Tooltip 的 12px 字、8pt 圆角、3/6 内边距、95% 缩放淡入。
 * 用法：把 <Hint text="…" /> 传给可聚焦控件（Button 的 tooltip、View 的 tooltip）。
 */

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
