import { AppMenu, AppMenuItem, AppMenuSeparator, BrandMark, Icon, Pressable, Spinner } from '@poietica/design-system'
import { signal, Text, token, View } from 'nsh'

export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'disabled' | 'error'

export interface HelpMenuProps {
  readonly docsUrl: string
  readonly repositoryUrl: string
  readonly updatePhase: () => UpdatePhase
  readonly onCheckUpdate: () => void
  readonly onOpenDevtools: () => void
  readonly onOpenUrl: (url: string) => void
}

const HEADER_BUTTON = 28
const ROW_FONT = 14
const ROW_LINE = 22.75

function hintOf(phase: UpdatePhase): string {
  switch (phase) {
    case 'checking':
      return '正在检查更新'
    case 'downloading':
      return '正在下载更新'
    case 'ready':
      return '新版本已就绪，点击安装'
    default:
      return '检查更新'
  }
}

export function HelpMenu(props: HelpMenuProps) {
  const open = signal(false)
  const busy = (): boolean => props.updatePhase() === 'checking' || props.updatePhase() === 'downloading'
  const disabled = (): boolean => busy() || props.updatePhase() === 'disabled'

  return (
    <AppMenu
      testID="help-menu"
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="top"
      align="end"
      offset={4}
      popupStyle={{ width: 160, minWidth: 160, maxWidth: 160, boxSizing: 'border-box' }}
      trigger={
        <Pressable
          testID="help-menu-trigger"
          accessibilityLabel="帮助"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: token('sidebar-accent') }}
          style={{
            width: HEADER_BUTTON,
            height: HEADER_BUTTON,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            backgroundColor: open() ? token('sidebar-accent') : 'transparent',
          }}
        >
          <Icon name="CircleQuestionMark" color={open() ? token('foreground') : token('muted-foreground')} />
        </Pressable>
      }
    >
      <AppMenuItem
        testID="help-docs"
        onSelect={() => {
          props.onOpenUrl(props.docsUrl)
        }}
      >
        <Icon name="BookOpen" color={token('muted-foreground')} />
        <Text style={{ flexShrink: 1, fontSize: ROW_FONT, lineHeight: ROW_LINE, color: token('foreground') }}>
          项目文档
        </Text>
      </AppMenuItem>

      <AppMenuItem
        testID="help-check-update"
        disabled={disabled()}
        closeOnSelect={false}
        onSelect={() => {
          props.onCheckUpdate()
        }}
      >
        <Icon name="Download" color={token('muted-foreground')} />
        <Text
          accessibilityLabel={hintOf(props.updatePhase())}
          style={{ flexShrink: 1, fontSize: ROW_FONT, lineHeight: ROW_LINE, color: token('foreground') }}
        >
          检查更新
        </Text>
        <View style={{ flex: 1 }} />
        <If when={props.updatePhase() === 'checking'}>
          <Spinner size={16} color={token('muted-foreground')} />
        </If>
      </AppMenuItem>

      <AppMenuItem
        testID="help-github"
        onSelect={() => {
          props.onOpenUrl(props.repositoryUrl)
        }}
      >
        <BrandMark name="github" color={token('muted-foreground')} />
        <Text style={{ flexShrink: 1, fontSize: ROW_FONT, lineHeight: ROW_LINE, color: token('foreground') }}>
          GitHub
        </Text>
      </AppMenuItem>

      <AppMenuSeparator style={{ marginHorizontal: -4 }} />

      <AppMenuItem
        testID="help-devtools"
        spacing={false}
        onSelect={() => {
          props.onOpenDevtools()
        }}
      >
        <Icon name="Code" color={token('muted-foreground')} />
        <Text style={{ flexShrink: 1, fontSize: ROW_FONT, lineHeight: ROW_LINE, color: token('foreground') }}>
          开发者工具
        </Text>
      </AppMenuItem>
    </AppMenu>
  )
}
