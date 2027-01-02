import { Icon } from '@poietica/ui/controls'
import { type JSX, token, View, type ViewStyle } from 'nsh'
import { Button } from 'nsh-ui'
import { ShimmerText } from './shimmer-text'

export const TOOL_MAX = 608
export const TOOL_INDENT = 22
export const TOOL_BODY_MAX = TOOL_MAX - TOOL_INDENT
export const TOOL_OUTPUT_MAX = 224

const ROW_CLASS =
  'h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent'

export interface ToolRowButtonProps {
  readonly testID?: string
  readonly label: string
  readonly expanded: boolean
  readonly disabled?: boolean
  readonly onPress: () => void
  readonly onHover?: (hovering: boolean) => void
  readonly children: JSX.Element
}

export function ToolRowButton(props: ToolRowButtonProps) {
  return (
    <Button
      variant="ghost"
      class={ROW_CLASS}
      testID={props.testID}
      focusable
      disabled={props.disabled === true}
      expandable
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.expanded }}
      onPress={props.onPress}
      onMouseEnter={() => props.onHover?.(true)}
      onMouseLeave={() => props.onHover?.(false)}
      style={{
        flex: '0 1 auto',
        minWidth: 0,
        minHeight: 24,
        maxWidth: TOOL_MAX,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
      }}
    >
      {props.children}
    </Button>
  )
}

export function ToolRowLabel(props: {
  readonly active: boolean
  readonly ink: string
  readonly text: string
  readonly testID?: string
}) {
  return (
    <ShimmerText
      active={props.active}
      base={props.active ? token('cp-ink-subtle') : props.ink}
      sweep={token('foreground')}
      shrink
      testID={props.testID}
      text={props.text}
      textStyle={{ fontSize: 14, lineHeight: 24, numberOfLines: 1 }}
    />
  )
}

export function ToolChevron(props: {
  readonly testID?: string
  readonly open: () => boolean
  readonly visible: () => boolean
}) {
  return (
    <View
      testID={props.testID}
      style={{
        width: 16,
        height: 16,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: props.visible() ? 1 : 0,
        rotate: props.open() ? 0 : -90,
      }}
    >
      <Icon name="ChevronDown" color={token('cp-ink-subtle')} />
    </View>
  )
}

export function ToolDrawerFrame(props: {
  readonly testID?: string
  readonly style?: ViewStyle
  readonly children: JSX.Element
}) {
  return (
    <View
      testID={props.testID}
      style={{
        marginTop: token('cp-control-gap'),
        marginLeft: TOOL_INDENT,
        maxWidth: TOOL_BODY_MAX,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-timeline-drawer-surface'),
        overflow: 'hidden',
        ...props.style,
      }}
    >
      {props.children}
    </View>
  )
}
