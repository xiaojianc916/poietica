import { BrandMark, Icon } from '@poietica/design-system'
import { signal, token } from 'nsh'
import { Button, DropdownMenu, DropdownMenuItem, DropdownMenuSeparator, Spinner } from 'nsh-ui'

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
    <DropdownMenu
      testID="help-menu"
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="top"
      align="end"
      contentStyle={{ width: 160, minWidth: 160, maxWidth: 160, boxSizing: 'border-box' }}
      trigger={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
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
          <Icon name="CircleHelp" color={open() ? token('foreground') : token('muted-foreground')} />
        </Button>
      }
    >
      <DropdownMenuItem
        testID="help-docs"
        onSelect={() => {
          props.onOpenUrl(props.docsUrl)
        }}
      >
        <Icon name="BookOpen" color={token('muted-foreground')} />
        文档
      </DropdownMenuItem>

      <DropdownMenuItem
        testID="help-check-update"
        disabled={disabled()}
        closeOnSelect={false}
        accessibilityLabel={hintOf(props.updatePhase())}
        onSelect={() => {
          props.onCheckUpdate()
        }}
      >
        <Icon name="Download" color={token('muted-foreground')} />
        检查更新
        <If when={props.updatePhase() === 'checking'}>
          <Spinner class="size-4 text-muted-foreground" />
        </If>
      </DropdownMenuItem>

      <DropdownMenuItem
        testID="help-github"
        onSelect={() => {
          props.onOpenUrl(props.repositoryUrl)
        }}
      >
        <BrandMark name="github" color={token('muted-foreground')} />
        GitHub
      </DropdownMenuItem>

      <DropdownMenuSeparator />

      <DropdownMenuItem
        testID="help-devtools"
        onSelect={() => {
          props.onOpenDevtools()
        }}
      >
        <Icon name="Code" color={token('muted-foreground')} />
        开发者工具
      </DropdownMenuItem>
    </DropdownMenu>
  )
}
