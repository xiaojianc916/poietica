import { type JSX, Scroll, type ScrollRef, type StyleProp, signal, View, type ViewStyle } from 'nsh'
import { Scrollbar } from 'nsh/base'

export interface ScrollAreaProps {
  children?: JSX.Element
  style?: StyleProp<ViewStyle>
  contentStyle?: StyleProp<ViewStyle>
  horizontal?: boolean
  showBar?: boolean
  testID?: string
}

export function ScrollArea(props: ScrollAreaProps) {
  const scroller = signal<ScrollRef | null>(null)

  return (
    <View style={[{ flex: 1, minHeight: 0, minWidth: 0, position: 'relative' }, props.style]}>
      <Scroll
        ref={(ref) => scroller.set(ref)}
        scrollbar={false}
        horizontal={props.horizontal}
        contentStyle={props.contentStyle}
        style={{ flex: 1 }}
        testID={props.testID}
      >
        {props.children}
      </Scroll>
      {props.showBar === false ? null : (
        <Scrollbar
          scroll={scroller() ?? undefined}
          axis={props.horizontal ? 'horizontal' : 'vertical'}
          mode="always"
          minThumbLength={20}
          style={
            props.horizontal
              ? { position: 'absolute', left: 0, right: 0, bottom: 0, height: 5 }
              : { position: 'absolute', top: 0, right: 0, bottom: 0, width: 5 }
          }
          thumbClass="bg-scrollbar-thumb hover:bg-scrollbar-thumb-hover"
          thumbStyle={{ borderRadius: 999 }}
        />
      )}
    </View>
  )
}
