import { AppMenu, AppMenuItem, AppMenuSeparator, color, Icon, points } from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'
import { Input } from 'nsh/base'
import { ShimmerText } from './timeline/shimmer-text'

export interface ThreadTitleMenuProps {
  readonly title: string
  readonly pinned: boolean
  readonly sessionId: string | null
  readonly onRename?: (title: string) => void
  readonly onSetPinned?: (pinned: boolean) => void
  readonly onExport?: () => void
  readonly onShare?: () => void
  readonly onCopySessionId?: () => void
  readonly onCreateAutomation?: () => void
  readonly renameRequest?: () => number
  readonly titling?: () => boolean
}

export function ThreadTitleMenu(props: ThreadTitleMenuProps) {
  const menuOpen = signal(false)
  const renaming = signal(false)
  const draft = signal('')

  const beginRename = (): void => {
    if (props.onRename === undefined) return
    draft.set(props.title)
    renaming.set(true)
  }

  const commitRename = (): void => {
    if (!renaming()) return
    renaming.set(false)
    const next = draft().trim()
    if (next !== '') props.onRename?.(next)
  }

  let handledRename = 0
  effect(() => {
    const request = props.renameRequest?.() ?? 0
    if (request === handledRename) return
    handledRename = request
    beginRename()
  })

  return (
    <View
      testID="thread-title-menu"
      style={{
        height: points('cp-control'),
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        minWidth: 0,
        maxWidth: '55%',
      }}
    >
      <Icon name="Laptop" color={color('cp-ink-muted')} />

      <If when={renaming()}>
        <View style={{ height: points('cp-control'), minWidth: 256, flexShrink: 1 }}>
          <Input
            testID="thread-title-rename"
            accessibilityLabel="重命名对话"
            value={draft()}
            autoFocus
            selectTextOnFocus
            submitBehavior="blurAndSubmit"
            onChange={(event) => draft.set(event.value)}
            onSubmit={() => commitRename()}
            onKeyPress={(event) => {
              if (event.key === 'Escape') renaming.set(false)
            }}
            style={{
              width: '100%',
              minHeight: points('cp-control'),
              height: points('cp-control'),
              paddingHorizontal: 6,
              borderWidth: 0,
              borderRadius: 8,
              backgroundColor: color('cp-hover'),
              color: color('cp-ink'),
              fontSize: 14,
              lineHeight: 20,
            }}
          />
        </View>
      </If>

      <If when={!renaming()}>
        <TitleLabel
          title={props.title}
          titling={props.titling}
          onRename={props.onRename === undefined ? undefined : beginRename}
        />
        <AppMenu
          testID="thread-title-actions"
          placement="bottom"
          align="start"
          offset={6}
          popupStyle={{ minWidth: 184 }}
          onOpenChange={(event) => menuOpen.set(event.open)}
          trigger={
            <View
              testID="thread-title-menu-trigger"
              role="button"
              accessibilityLabel="对话操作"
              accessibilityState={{ expanded: menuOpen() }}
              hoverStyle={{ backgroundColor: color('cp-hover') }}
              style={{
                width: points('cp-control-sm'),
                height: points('cp-control-sm'),
                flexShrink: 0,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 8,
                backgroundColor: menuOpen() ? color('cp-hover') : 'transparent',
              }}
            >
              <Icon name="ChevronDown" color={color('cp-ink-subtle')} />
            </View>
          }
        >
          <If when={props.onSetPinned !== undefined}>
            <MenuAction
              testID="thread-title-pin"
              icon={props.pinned ? 'PinOff' : 'Pin'}
              label={props.pinned ? '取消置顶' : '置顶会话'}
              onSelect={() => props.onSetPinned?.(!props.pinned)}
            />
          </If>
          <If when={props.onRename !== undefined}>
            <MenuAction
              testID="thread-title-rename-action"
              icon="Pencil"
              label="重命名"
              onSelect={() => {
                setTimeout(beginRename, 0)
              }}
            />
          </If>
          <If when={props.onExport !== undefined}>
            <MenuAction
              testID="thread-title-export"
              icon="Download"
              label="导出会话"
              onSelect={() => props.onExport?.()}
            />
          </If>
          <If when={props.onShare !== undefined}>
            <MenuAction
              testID="thread-title-share"
              icon="Link2"
              label="复制会话链接"
              onSelect={() => props.onShare?.()}
            />
          </If>
          <If when={props.onCopySessionId !== undefined && props.sessionId !== null}>
            <MenuAction
              testID="thread-title-copy-session"
              icon="Copy"
              label="复制 Session ID"
              onSelect={() => props.onCopySessionId?.()}
            />
          </If>
          <If when={props.onCreateAutomation !== undefined}>
            <AppMenuSeparator />
            <MenuAction
              testID="thread-title-automation"
              icon="AlarmClock"
              label="创建定时任务"
              onSelect={() => props.onCreateAutomation?.()}
            />
          </If>
        </AppMenu>
      </If>
    </View>
  )
}

function TitleLabel(props: {
  readonly title: string
  readonly titling?: () => boolean
  readonly onRename?: () => void
}) {
  const titling = (): boolean => props.titling?.() === true
  if (props.onRename === undefined) {
    return (
      <View
        style={{
          height: points('cp-control-sm'),
          minWidth: 0,
          paddingHorizontal: 6,
          justifyContent: 'center',
        }}
      >
        <TitleText title={props.title} titling={titling} />
      </View>
    )
  }

  return (
    <View
      testID="thread-title-label"
      role={titling() ? undefined : 'button'}
      accessibilityLabel={titling() ? undefined : '重命名对话'}
      onPress={titling() ? undefined : props.onRename}
      hoverStyle={titling() ? undefined : { backgroundColor: color('cp-hover') }}
      style={{
        height: points('cp-control-sm'),
        flexShrink: 1,
        minWidth: 0,
        paddingHorizontal: 6,
        justifyContent: 'center',
        borderRadius: 8,
        overflow: 'hidden',
      }}
    >
      <TitleText title={props.title} titling={titling} />
    </View>
  )
}

const TITLING = '正在生成标题…'
const TITLE_STYLE = {
  fontSize: 14,
  lineHeight: 20,
  numberOfLines: 1,
} as const

function TitleText(props: { readonly title: string; readonly titling: () => boolean }) {
  return (
    <If
      when={props.titling()}
      else={
        <Text testID="thread-title" style={{ ...TITLE_STYLE, color: color('cp-ink') }}>
          {props.title}
        </Text>
      }
    >
      {() => (
        <ShimmerText
          active
          base={color('cp-ink-subtle')}
          sweep={color('cp-ink')}
          testID="thread-title"
          text={TITLING}
          textStyle={TITLE_STYLE}
        />
      )}
    </If>
  )
}

function MenuAction(props: {
  readonly testID: string
  readonly icon: 'Pin' | 'PinOff' | 'Pencil' | 'Download' | 'Link2' | 'Copy' | 'AlarmClock'
  readonly label: string
  readonly onSelect: () => void
}) {
  return (
    <AppMenuItem testID={props.testID} onSelect={props.onSelect}>
      <Icon name={props.icon} color={color('muted-foreground')} />
      <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>{props.label}</Text>
    </AppMenuItem>
  )
}
