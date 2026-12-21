import { AppMenu, AppMenuItem, AppMenuSeparator, Icon, Pressable } from '@poietica/design-system'
import { signal, Text, token, View } from 'nsh'
import type { BrowserRuntime } from './browser-runtime'
import { clampZoom, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, zoomPercent } from './zoom'

interface MenuRow {
  readonly kind: 'item' | 'divider' | 'zoom'
  readonly id: string
  readonly label?: string
  readonly submenu?: boolean
}

const COMMAND_ROWS: readonly MenuRow[] = [
  { kind: 'item', id: 'find', label: '在页面中查找' },
  { kind: 'item', id: 'print', label: '打印' },
  { kind: 'divider', id: 'after-print' },
  { kind: 'zoom', id: 'zoom' },
  { kind: 'divider', id: 'after-zoom' },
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

function ZoomStep(props: {
  readonly label: string
  readonly testID: string
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly onPress: () => void
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: token('menu-hover') }}
      style={{
        width: 24,
        height: 24,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
      }}
    >
      <Icon name={props.icon} color={token('foreground')} size={16} />
    </Pressable>
  )
}

function ZoomRow(props: { readonly level: () => number; readonly onZoom: (level: number) => void }) {
  return (
    <View
      accessibilityLabel="缩放"
      style={{
        minHeight: token('control-height-sm'),
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
      }}
    >
      <Text
        style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, numberOfLines: 1, color: token('foreground') }}
      >
        缩放
      </Text>
      <ZoomStep
        testID="browser-zoom-out"
        label="缩小"
        icon="Minus"
        onPress={() => props.onZoom(clampZoom(props.level() - ZOOM_STEP))}
      />
      <Text
        testID="browser-zoom-percent"
        style={{
          width: 40,
          flexShrink: 0,
          textAlign: 'center',
          fontSize: 12,
          lineHeight: 16,
          fontWeight: '400',
          opacity: 0.7,
          color: token('foreground'),
        }}
      >
        {`${String(zoomPercent(props.level()))}%`}
      </Text>
      <ZoomStep
        testID="browser-zoom-in"
        label="放大"
        icon="Plus"
        onPress={() => props.onZoom(clampZoom(props.level() + ZOOM_STEP))}
      />
      <ZoomStep testID="browser-zoom-reset" label="重置缩放" icon="RotateCcw" onPress={() => props.onZoom(0)} />
    </View>
  )
}

export function BrowserOverflowMenu(props: { readonly runtime: BrowserRuntime }) {
  const open = signal(false)
  const recent = () => props.runtime.recentlyClosed()
  const zoomLevel = () => props.runtime.zoomOfActive()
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
        <Pressable
          testID="browser-menu-trigger"
          accessibilityLabel="更多操作"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: token('launcher'), opacity: 1 }}
          style={{
            width: 24,
            height: 24,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            backgroundColor: 'transparent',
            opacity: 0.6,
          }}
        >
          <Icon name="MoreHorizontal" color={token('foreground')} size={16} />
        </Pressable>
      }
    >
      <Each of={COMMAND_ROWS} key={(row) => row.id}>
        {(row) => {
          const entry = row()
          if (entry.kind === 'divider') return <AppMenuSeparator />
          if (entry.kind === 'zoom') {
            return <ZoomRow level={zoomLevel} onZoom={(level) => props.runtime.setActiveZoom(level)} />
          }
          return (
            <AppMenuItem disabled testID={`browser-menu-${entry.id}`} spacing={false}>
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 12,
                  lineHeight: 16,
                  numberOfLines: 1,
                  color: token('foreground'),
                }}
              >
                {entry.label ?? ''}
              </Text>
              {entry.submenu === true ? <Icon name="ChevronRight" color={token('muted-foreground')} size={14} /> : null}
            </AppMenuItem>
          )
        }}
      </Each>
      <AppMenuSeparator />
      <If
        when={recent().length > 0}
        else={
          <AppMenuItem disabled spacing={false}>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
              没有最近关闭的标签页
            </Text>
          </AppMenuItem>
        }
      >
        <Each of={recent()} key={(item, index) => `${item.url}#${index}`}>
          {(item, index) => (
            <AppMenuItem
              testID={`browser-reopen-${index()}`}
              onSelect={() => {
                open.set(false)
                props.runtime.reopenClosed(index())
              }}
            >
              <Icon name="History" color={token('muted-foreground')} size={14} />
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 12,
                  lineHeight: 16,
                  numberOfLines: 1,
                  color: token('foreground'),
                }}
              >
                {item().title}
              </Text>
              <Icon name="ChevronRight" color={token('muted-foreground')} size={14} />
            </AppMenuItem>
          )}
        </Each>
      </If>
    </AppMenu>
  )
}

export { ZOOM_MAX, ZOOM_MIN }
