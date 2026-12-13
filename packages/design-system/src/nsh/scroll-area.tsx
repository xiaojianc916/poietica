import { type JSX, Scroll, type ScrollRef, type StyleProp, signal, View, type ViewStyle } from 'nsh'
import { Scrollbar } from 'nsh/base'

/*
 * 滚动区：Scroll + 5px 自绘滚动条（颜色/悬停/圆角全走令牌）。
 * 覆盖式，贴右缘；track 透明，拇指宽度就是槽宽，与现有 ::-webkit-scrollbar 一致。
 */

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
