import { Icon } from '@poietica/design-system'
import { Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import type { LinkRow } from './model'
import { ShimmerText } from './shimmer-text'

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
  const ink = () => (props.hovered() || props.open() ? token('foreground') : token('cp-ink-subtle'))
  return (
    <View style={{ paddingVertical: 4 }}>
      <Button
        variant="ghost"
        testID={`link-row-${props.row.key}`}
        accessibilityLabel={text().line}
        expanded={props.open()}
        class="max-w-152 min-h-6 self-start justify-start gap-1.5 rounded-md px-0 py-0 font-normal corner-squircle"
        onPress={props.onToggle}
        onMouseEnter={() => props.onHover(true)}
        onMouseLeave={() => props.onHover(false)}
        style={{
          minHeight: 24,
          maxWidth: 608,
          gap: 6,
        }}
      >
        <Icon name="Wifi" color={ink()} />
        {inFlight() ? (
          <ShimmerText
            active
            base={token('cp-ink-subtle')}
            sweep={token('foreground')}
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
          <Icon name="ChevronDown" color={token('cp-ink-subtle')} />
        </View>
      </Button>
      <If when={props.open()}>
        <View
          testID={`link-body-${props.row.key}`}
          style={{
            marginTop: 6,
            marginLeft: 22,
            maxWidth: 586,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            paddingVertical: 10,
            paddingHorizontal: 12,
            backgroundColor: token('cp-timeline-drawer-surface'),
          }}
        >
          <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('muted-foreground') }}>{text().detail}</Text>
        </View>
      </If>
    </View>
  )
}
