import type { StyleProp, TextStyle } from 'nsh'
import { Shimmer, ThemeScope } from 'nsh-ui'

export interface ShimmerTextProps {
  readonly active: boolean
  readonly base: string
  readonly sweep: string
  readonly shrink?: boolean
  readonly text: string
  readonly testID?: string
  readonly textStyle: StyleProp<TextStyle>
}

function numberOfLinesOf(style: StyleProp<TextStyle>): number | undefined {
  if (Array.isArray(style)) {
    let lines: number | undefined
    for (const part of style) {
      const value = numberOfLinesOf(part)
      if (value !== undefined) lines = value
    }
    return lines
  }
  if (typeof style !== 'object' || style === null) return undefined
  return (style as TextStyle).numberOfLines
}

export function ShimmerText(props: ShimmerTextProps) {
  const singleLine = numberOfLinesOf(props.textStyle) === 1
  return (
    <ThemeScope
      tokens={{
        'shimmer-foreground': props.base,
        'shimmer-highlight-foreground': props.sweep,
        'shimmer-animate': props.active ? 1 : 0,
      }}
      style={{
        flexDirection: 'row',
        ...(props.shrink === true ? { flexShrink: 1, minWidth: 0 } : { alignSelf: 'flex-start' }),
      }}
    >
      <Shimmer
        testID={props.testID}
        class={singleLine ? 'truncate' : undefined}
        style={[props.textStyle, { flexShrink: 1, minWidth: 0 }]}
      >
        {props.text}
      </Shimmer>
    </ThemeScope>
  )
}
