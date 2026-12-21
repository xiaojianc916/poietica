import { type JSX, Scroll, type StyleProp, type ViewStyle } from 'nsh'
import type { ScrollbarMode, ScrollbarTheme } from 'nsh/base'

export interface ScrollAreaProps {
  children?: JSX.Element
  style?: StyleProp<ViewStyle>
  contentStyle?: StyleProp<ViewStyle>
  horizontal?: boolean
  showBar?: boolean
  testID?: string
}

const BAR_LOOK = {
  vertical: {
    class: 'absolute inset-y-0 right-0 w-[5px] bg-transparent',
    thumbClass: 'w-[5px] rounded-full bg-scrollbar-thumb hover:bg-scrollbar-thumb-hover corner-round',
  },
  horizontal: {
    class: 'absolute inset-x-0 bottom-0 h-[5px] bg-transparent',
    thumbClass: 'h-[5px] rounded-full bg-scrollbar-thumb hover:bg-scrollbar-thumb-hover corner-round',
  },
} as const

export function scrollbarTheme(horizontal: boolean, mode: ScrollbarMode = 'always'): ScrollbarTheme {
  return horizontal
    ? { mode, minThumbLength: 20, horizontal: BAR_LOOK.horizontal }
    : { mode, minThumbLength: 20, vertical: BAR_LOOK.vertical }
}

export function ScrollArea(props: ScrollAreaProps) {
  return (
    <Scroll
      horizontal={props.horizontal}
      scrollbar={props.showBar === false ? false : scrollbarTheme(props.horizontal === true)}
      contentStyle={props.contentStyle}
      style={[{ flex: 1, minHeight: 0, minWidth: 0 }, props.style]}
      testID={props.testID}
    >
      {props.children}
    </Scroll>
  )
}
