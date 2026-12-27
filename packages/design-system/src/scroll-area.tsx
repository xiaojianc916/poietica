import { type JSX, Scroll, type StyleProp, type ViewStyle } from 'nsh'
import type { ScrollbarMode, ScrollbarMotion, ScrollbarTheme } from 'nsh/base'

export interface ScrollAreaProps {
  children?: JSX.Element
  style?: StyleProp<ViewStyle>
  contentStyle?: StyleProp<ViewStyle>
  horizontal?: boolean
  showBar?: boolean
  mode?: ScrollbarMode
  testID?: string
}

const MIN_THUMB_LENGTH = 32
const MOTION: ScrollbarMotion = { idle: 800, enter: 0, exit: 200 }
const TRACK = 'group absolute bg-transparent'
const THUMB =
  'self-end rounded-full bg-scrollbar-thumb corner-round transition-colors duration-150 group-hover:bg-scrollbar-thumb-hover active:bg-scrollbar-thumb-active motion-reduce:transition-none'

const BAR_LOOK = {
  vertical: {
    class: `${TRACK} inset-y-0 right-0 w-4 py-0.75 pr-0.75`,
    thumbClass: `${THUMB} w-1`,
  },
  horizontal: {
    class: `${TRACK} inset-x-0 bottom-0 h-4 px-0.75 pb-0.75`,
    thumbClass: `${THUMB} h-1`,
  },
} as const

export function scrollbarTheme(horizontal: boolean, mode: ScrollbarMode = 'hover'): ScrollbarTheme {
  return horizontal
    ? { mode, motion: MOTION, minThumbLength: MIN_THUMB_LENGTH, horizontal: BAR_LOOK.horizontal }
    : { mode, motion: MOTION, minThumbLength: MIN_THUMB_LENGTH, vertical: BAR_LOOK.vertical }
}

export function appScrollbarTheme(mode: ScrollbarMode = 'hover'): ScrollbarTheme {
  return {
    mode,
    motion: MOTION,
    minThumbLength: MIN_THUMB_LENGTH,
    vertical: BAR_LOOK.vertical,
    horizontal: BAR_LOOK.horizontal,
  }
}

export function ScrollArea(props: ScrollAreaProps) {
  return (
    <Scroll
      horizontal={props.horizontal}
      scrollbar={props.showBar === false ? false : scrollbarTheme(props.horizontal === true, props.mode)}
      contentStyle={props.contentStyle}
      style={[{ flex: 1, minHeight: 0, minWidth: 0 }, props.style]}
      testID={props.testID}
    >
      {props.children}
    </Scroll>
  )
}
