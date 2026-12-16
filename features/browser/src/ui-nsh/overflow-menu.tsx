import { AppMenu, AppMenuItem, AppMenuSeparator, color, Icon } from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'
import type { BrowserRuntime } from './browser-runtime'

/*
 * 浏览器工具栏右端的「更多操作」菜单（照 `ui/overflow-menu.tsx`）。
 * 原版菜单里那些浏览器命令（查找、打印、设备工具栏、截图、凭据、下载、历史、清数据、设置）
 * 在 Electron 宿主里本来就没接（commands 传空对象，全部禁用，title「此命令尚未接入」）；
 * 这里同样画出来并禁用，保持卡面与行清单一致。缩放行与拾取按钮在当前 nsh WebView 没有对应能力
 * （WebViewRef 无 setZoom，拾取依赖 Electron 宿主隔离世界脚本），不摆假控件，记在 refactor-log 偏差里。
 * 真正可用的是「最近关闭」：从 BrowserRuntime.recentlyClosed 读，点了重开。
 */

interface MenuRow {
  readonly kind: 'item' | 'divider'
  readonly id: string
  readonly label?: string
  readonly submenu?: boolean
}

const COMMAND_ROWS: readonly MenuRow[] = [
  { kind: 'item', id: 'find', label: '在页面中查找' },
  { kind: 'item', id: 'print', label: '打印' },
  { kind: 'divider', id: 'after-print' },
  { kind: 'item', id: 'device-toolbar', label: '显示设备工具栏' },
  { kind: 'item', id: 'screenshot', label: '截取屏幕截图' },
  { kind: 'divider', id: 'after-capture' },
  { kind: 'item', id: 'import-credentials', label: '导入 Cookie 和密码…' },
  { kind: 'item', id: 'credentials', label: '密码和自动填充', submenu: true },
  { kind: 'item', id: 'downloads', label: '下载' },
  { kind: 'item', id: 'history', label: '历史记录' },
  { kind: 'item', id: 'clear-browsing-data', label: '清除浏览数据' },
  { kind: 'divider', id: 'after-data' },
  { kind: 'item', id: 'settings', label: '浏览器设置' },
]

export function BrowserOverflowMenu(props: { readonly runtime: BrowserRuntime }) {
  const open = signal(false)
  const recent = () => props.runtime.recentlyClosed()
  return (
    <AppMenu
      testID="browser-menu"
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="bottom"
      align="end"
      offset={4}
      popupStyle={{ width: 256, minWidth: 256, maxWidth: 256, boxSizing: 'border-box' }}
      trigger={
        <View
          testID="browser-menu-trigger"
          role="button"
          accessibilityLabel="更多操作"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('launcher'), opacity: 1 }}
          style={{
            width: 24,
            height: 24,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 8,
            backgroundColor: 'transparent',
            opacity: 0.6,
          }}
        >
          <Icon name="MoreHorizontal" color={color('foreground')} size={16} />
        </View>
      }
    >
      <>
        <Each of={COMMAND_ROWS} key={(row) => row.id}>
          {(row) => {
            const entry = row()
            if (entry.kind === 'divider') return <AppMenuSeparator />
            return (
              <AppMenuItem disabled testID={`browser-menu-${entry.id}`} spacing={false}>
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 12,
                    lineHeight: 16,
                    numberOfLines: 1,
                    color: color('foreground'),
                  }}
                >
                  {entry.label ?? ''}
                </Text>
                {entry.submenu === true ? (
                  <Icon name="ChevronRight" color={color('muted-foreground')} size={14} />
                ) : null}
              </AppMenuItem>
            )
          }}
        </Each>
        <AppMenuSeparator />
        <If
          when={recent().length > 0}
          else={
            <AppMenuItem disabled spacing={false}>
              <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: color('foreground') }}>
                没有最近关闭的标签页
              </Text>
            </AppMenuItem>
          }
        >
          <>
            <Each of={recent()} key={(item, index) => `${item.url}#${index}`}>
              {(item, index) => (
                <AppMenuItem
                  testID={`browser-reopen-${index()}`}
                  onSelect={() => {
                    open.set(false)
                    props.runtime.reopenClosed(index())
                  }}
                >
                  <Icon name="History" color={color('muted-foreground')} size={14} />
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 12,
                      lineHeight: 16,
                      numberOfLines: 1,
                      color: color('foreground'),
                    }}
                  >
                    {item().title}
                  </Text>
                  <Icon name="ChevronRight" color={color('muted-foreground')} size={14} />
                </AppMenuItem>
              )}
            </Each>
          </>
        </If>
      </>
    </AppMenu>
  )
}
