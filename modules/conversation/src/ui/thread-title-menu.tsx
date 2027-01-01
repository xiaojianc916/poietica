import { Icon, TextField } from '@poietica/ui/controls'
import { effect, Overlay, signal, Text, token, View, type ViewRef, type ViewStyle } from 'nsh'
import { Button, DropdownMenu, DropdownMenuItem, DropdownMenuSeparator, Spinner } from 'nsh-ui'
import { ShimmerText } from './timeline/shimmer-text'

export interface ThreadTitleMenuProps {
  readonly title: string
  readonly pinned: boolean
  readonly sessionId: string | null
  readonly onRename?: (title: string) => void
  readonly onSetPinned?: (pinned: boolean) => void
  readonly onExport?: () => void
  readonly onShare?: () => void | Promise<void>
  readonly onCopySessionId?: () => void
  readonly onCreateAutomation?: () => void
  readonly renameRequest?: () => number
  readonly titling?: () => boolean
}

export function ThreadTitleMenu(props: ThreadTitleMenuProps) {
  const menuOpen = signal(false)
  const renaming = signal(false)
  const sharing = signal(false)
  const draft = signal('')
  let renameTimer: ReturnType<typeof setTimeout> | undefined
  let menuAnchor: ViewRef | null = null

  effect(() => () => {
    if (renameTimer !== undefined) {
      clearTimeout(renameTimer)
      renameTimer = undefined
    }
  })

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

  const share = async (): Promise<void> => {
    if (sharing() || props.onShare === undefined) return
    sharing.set(true)
    try {
      await props.onShare()
    } finally {
      sharing.set(false)
      menuOpen.set(false)
    }
  }

  let handledRename = 0
  effect(() => {
    const request = props.renameRequest?.() ?? 0
    if (request === handledRename) return
    handledRename = request
    let active = true
    void Promise.resolve().then(() => {
      if (active) beginRename()
    })
    return () => {
      active = false
    }
  })

  return (
    <View
      ref={(ref) => {
        menuAnchor = ref
      }}
      testID="thread-title-menu"
      style={{
        height: token('cp-control'),
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        minWidth: 0,
        maxWidth: '55%',
      }}
    >
      <Icon name="Laptop" color={token('muted-foreground')} />

      <If when={renaming()}>
        {() => (
          <>
            <View style={{ height: token('cp-control'), minWidth: 256, flexShrink: 1 }}>
              <TextField
                variant="bare"
                testID="thread-title-rename"
                accessibilityLabel="重命名对话"
                value={draft()}
                autoFocus
                selectTextOnFocus
                submitBehavior="blurAndSubmit"
                onChange={({ value }) => draft.set(value)}
                onSubmit={() => commitRename()}
                onKeyPress={(event) => {
                  if (event.key === 'Escape') renaming.set(false)
                }}
                style={{
                  width: '100%',
                  minHeight: token('cp-control'),
                  height: token('cp-control'),
                  paddingHorizontal: 6,
                  borderWidth: 0,
                  borderRadius: token('radius-md'),
                  borderCurve: 'continuous',
                  backgroundColor: token('cp-hover'),
                  color: token('foreground'),
                  fontSize: 14,
                  lineHeight: 20,
                }}
              />
            </View>
            <Overlay anchor={menuAnchor} onPressOutside={() => commitRename()} />
          </>
        )}
      </If>

      <If when={!renaming()}>
        <TitleLabel
          title={props.title}
          titling={props.titling}
          onRename={props.onRename === undefined ? undefined : beginRename}
        />
        <DropdownMenu
          testID="thread-title-actions"
          open={menuOpen()}
          placement="bottom"
          align="start"
          contentStyle={{ minWidth: 184 }}
          onOpenChange={(event) => menuOpen.set(event.open)}
          trigger={
            <Button
              variant="ghost"
              class="h-auto justify-start p-0 font-normal"
              testID="thread-title-menu-trigger"
              accessibilityLabel="这条对话的操作"
              accessibilityState={{ expanded: menuOpen() }}
              hoverStyle={{ backgroundColor: token('cp-hover') }}
              style={{
                width: token('cp-control-sm'),
                height: token('cp-control-sm'),
                flexShrink: 0,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: token('radius-md'),
                borderCurve: 'continuous',
                backgroundColor: menuOpen() ? token('cp-hover') : 'transparent',
              }}
            >
              <Icon name="ChevronDown" color={token('cp-ink-subtle')} />
            </Button>
          }
        >
          <If when={props.onSetPinned !== undefined}>
            <MenuAction
              testID="thread-title-pin"
              icon={props.pinned ? 'PinOff' : 'Pin'}
              label={props.pinned ? '取消置顶' : '置顶对话'}
              onSelect={() => props.onSetPinned?.(!props.pinned)}
            />
          </If>
          <If when={props.onRename !== undefined}>
            <MenuAction
              testID="thread-title-rename-action"
              icon="Pencil"
              label="重命名"
              onSelect={() => {
                if (renameTimer !== undefined) clearTimeout(renameTimer)
                renameTimer = setTimeout(() => {
                  renameTimer = undefined
                  beginRename()
                }, 0)
              }}
            />
          </If>
          <If when={props.onExport !== undefined}>
            <MenuAction
              testID="thread-title-export"
              icon="Download"
              label="导出对话…"
              onSelect={() => props.onExport?.()}
            />
          </If>
          <If when={props.onShare !== undefined}>
            <DropdownMenuItem
              testID="thread-title-share"
              disabled={sharing()}
              closeOnSelect={false}
              accessibilityLabel={sharing() ? '正在生成对话链接' : '复制对话链接…'}
              onSelect={() => {
                void share()
              }}
            >
              <Icon name="Link2" color={token('muted-foreground')} />
              复制对话链接…
              <If when={sharing()}>
                <Spinner testID="thread-title-share-spinner" class="size-4 text-muted-foreground" />
              </If>
            </DropdownMenuItem>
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
            <DropdownMenuSeparator />
            <MenuAction
              testID="thread-title-automation"
              icon="AlarmClock"
              label="创建定时任务"
              onSelect={() => props.onCreateAutomation?.()}
            />
          </If>
        </DropdownMenu>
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
          height: token('cp-control-sm'),
          minWidth: 0,
          paddingHorizontal: 6,
          justifyContent: 'center',
        }}
      >
        <TitleText title={props.title} titling={titling} />
      </View>
    )
  }

  const labelStyle = (): ViewStyle => ({
    height: token('cp-control-sm'),
    flexShrink: 1,
    minWidth: 0,
    paddingHorizontal: 6,
    justifyContent: 'center',
    borderRadius: token('radius-md'),
    borderCurve: 'continuous',
    overflow: 'hidden',
  })
  return (
    <If
      when={titling()}
      else={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          testID="thread-title-label"
          accessibilityLabel="重命名对话"
          onPress={props.onRename}
          hoverStyle={{ backgroundColor: token('cp-hover') }}
          style={labelStyle()}
        >
          <TitleText title={props.title} titling={titling} />
        </Button>
      }
    >
      <View testID="thread-title-label" style={labelStyle()}>
        <TitleText title={props.title} titling={titling} />
      </View>
    </If>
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
        <Text testID="thread-title" style={{ ...TITLE_STYLE, color: token('foreground') }}>
          {props.title}
        </Text>
      }
    >
      {() => (
        <ShimmerText
          active
          base={token('cp-ink-subtle')}
          sweep={token('foreground')}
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
  readonly icon: 'Pin' | 'PinOff' | 'Pencil' | 'Download' | 'Copy' | 'AlarmClock'
  readonly label: string
  readonly onSelect: () => void
}) {
  return (
    <DropdownMenuItem testID={props.testID} onSelect={props.onSelect}>
      <Icon name={props.icon} color={token('muted-foreground')} />
      {props.label}
    </DropdownMenuItem>
  )
}
