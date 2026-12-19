import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { Collapsible } from 'nsh/base'

export interface CollapsePanelProps {
  readonly open: () => boolean
  readonly children: () => JSX.Element
  readonly style?: StyleProp<ViewStyle>
  readonly testID?: string
}

export function CollapsePanel(props: CollapsePanelProps) {
  return (
    <Collapsible
      open={props.open()}
      reveal
      revealSpring={{ stiffness: 400, damping: 40 }}
      content={props.children()}
      style={props.style}
      testID={props.testID}
    />
  )
}
