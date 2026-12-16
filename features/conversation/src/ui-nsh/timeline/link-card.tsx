import { color, Icon } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'
import type { LinkRow } from './model'
import { ShimmerText } from './shimmer-text'

/*
 * 一次断线卡片（照 `ui/timeline/view/link-card.tsx` + flow-row.css / tool-call.css 的行几何）：
 * 24 高一句话（Wifi 图标 + 状态句 + 展开箭头），点开在这一行下面显示原因正文；
 * 重连中（retrying）且会话在跑时标签带扫光。
 */

function say(link: LinkRow['link']): { readonly line: string; readonly detail: string } {
  switch (link.state) {
    case 'retrying':
      return {
        detail: link.reason,
        line: `正在重新连接 ${String(link.attempt ?? 0)}/${String(link.of ?? 0)}`,
      }
    case 'recovered':
      return { detail: link.reason, line: '连接已恢复' }
    case 'severed':
      return { detail: link.reason, line: `连接已断开 · 已重试 ${String(link.attempts ?? 0)} 次` }
  }
}

export interface LinkCardProps {
  readonly row: LinkRow
  readonly open: () => boolean
  readonly hovered: () => boolean
  readonly live: () => boolean
  readonly onToggle: () => void
  readonly onHover: (hovering: boolean) => void
}

export function LinkCard(props: LinkCardProps) {
  const text = () => say(props.row.link)
  const inFlight = () => props.live() && props.row.link.state === 'retrying'
  const ink = () => (props.hovered() || props.open() ? color('cp-ink') : color('cp-timeline-quiet-text'))
  return (
    <View style={{ paddingVertical: 4 }}>
      <View
        testID={`link-row-${props.row.key}`}
        role="button"
        accessibilityLabel={text().line}
        accessibilityState={{ expanded: props.open() }}
        onPress={props.onToggle}
        onMouseEnter={() => props.onHover(true)}
        onMouseLeave={() => props.onHover(false)}
        style={{
          minHeight: 24,
          maxWidth: 608,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          alignSelf: 'flex-start',
          cursor: 'pointer',
        }}
      >
        <Icon name="Wifi" color={ink()} />
        {inFlight() ? (
          <ShimmerText
            active
            base={color('cp-timeline-quiet-text')}
            sweep={color('cp-ink')}
            shrink
            testID={`link-label-${props.row.key}`}
            text={text().line}
            textStyle={{ fontSize: 14, lineHeight: 24, numberOfLines: 1 }}
          />
        ) : (
          <Text
            testID={`link-label-${props.row.key}`}
            style={{ flexShrink: 1, minWidth: 0, fontSize: 14, lineHeight: 24, numberOfLines: 1, color: ink() }}
          >
            {text().line}
          </Text>
        )}
        <View
          testID={`link-chevron-${props.row.key}`}
          style={{
            width: 16,
            height: 16,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: props.open() || props.hovered() ? 1 : 0,
            rotate: props.open() ? 0 : -90,
          }}
        >
          <Icon name="ChevronDown" color={color('cp-timeline-quiet-text')} />
        </View>
      </View>
      <If when={props.open()}>
        <View
          testID={`link-body-${props.row.key}`}
          style={{
            marginTop: 6,
            marginLeft: 22,
            maxWidth: 586,
            borderRadius: 8,
            paddingVertical: 10,
            paddingHorizontal: 12,
            backgroundColor: color('cp-timeline-drawer-surface'),
          }}
        >
          <Text style={{ fontSize: 13, lineHeight: 19.5, color: color('cp-ink-muted') }}>{text().detail}</Text>
        </View>
      </If>
    </View>
  )
}
