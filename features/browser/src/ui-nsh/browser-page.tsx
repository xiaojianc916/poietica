import { Button, color, Icon, points, TextField } from '@poietica/design-system/nsh'
import { effect, Text, View, WebView, type WebViewRef } from 'nsh'
import type { BrowserRuntime, BrowserTab } from './browser-runtime'

/*
 * 浏览器面板：标签条 + 地址栏 + 后退/前进/刷新 + 当前标签的 WebView（只查看）。
 * 标签真相与地址草稿归 BrowserRuntime（随应用存活、切坞不丢）；agent 控浏览器仍走外部 Chromium。
 * 打开 NSH 的侧栏「浏览器」整页与右坞浏览器格共用同一只运行时，页签、地址在各处一致。
 */

export interface BrowserPageProps {
  readonly runtime: BrowserRuntime
}

export function BrowserPage(props: BrowserPageProps) {
  const runtime = props.runtime
  let webview: WebViewRef | null = null
  let addressRef: { focus(): void } | null = null
  const active = (): BrowserTab | null => runtime.active()

  /* 首次挂上给一枚空白标签；用户亲手关掉最后一枚后保持空态，重挂时再补一枚。 */
  let initialized = false
  effect(() => {
    if (!initialized && runtime.tabs().length === 0) {
      initialized = true
      runtime.newTab()
    }
  })

  /* 「聚焦地址栏」命令：只认新请求；输入框 ref 挂上后才能聚焦。 */
  let handledFocus = 0
  effect(() => {
    const request = runtime.focusRequest()
    if (request === handledFocus) return
    handledFocus = request
    addressRef?.focus()
  })

  const go = (raw: string): void => {
    const tab = active()
    if (tab === null) {
      const id = runtime.newTab()
      runtime.go(id, raw)
      return
    }
    runtime.go(tab.id, raw)
  }

  const editAddress = (value: string): void => {
    const tab = active()
    if (tab !== null) {
      runtime.setAddress(tab.id, value)
      return
    }
    const id = runtime.newTab()
    runtime.setAddress(id, value)
  }

  const navigate = (event: Parameters<BrowserRuntime['onNavigation']>[1]): void => {
    const id = runtime.activeId()
    if (id !== null) runtime.onNavigation(id, event)
  }

  const fail = (message: string): void => {
    const id = runtime.activeId()
    if (id !== null) runtime.onError(id, message)
  }

  return (
    <View testID="browser-page" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
      {/* 标签条：与终端同款的 32pt 药丸栏，每枚标签自己的标题与关闭键。 */}
      <View
        style={{
          height: 32,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 10,
          borderBottomWidth: 1,
          borderBottomColor: color('card-divider'),
        }}
      >
        <Each of={runtime.tabs()} key={(tab) => tab.id}>
          {(tab) => (
            <View
              testID={`browser-tab-${tab().id}`}
              role="button"
              accessibilityLabel={tab().title}
              accessibilityState={{ selected: runtime.activeId() === tab().id }}
              onPress={() => runtime.select(tab().id)}
              hoverStyle={{ backgroundColor: color('dock-hover') }}
              style={{
                height: 24,
                maxWidth: 180,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                borderRadius: 6,
                backgroundColor: runtime.activeId() === tab().id ? color('control-hover') : 'transparent',
              }}
            >
              <Icon name={tab().loading ? 'LoaderCircle' : 'Globe'} color={color('muted-foreground')} size={12} />
              <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground'), numberOfLines: 1 }}>
                {tab().title}
              </Text>
              <View
                testID={`browser-close-${tab().id}`}
                role="button"
                accessibilityLabel={`关闭${tab().title}`}
                onPress={() => runtime.close(tab().id)}
                style={{ width: 14, height: 14, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="X" color={color('muted-foreground')} size={12} />
              </View>
            </View>
          )}
        </Each>
        <View style={{ flex: 1 }} />
        <View
          testID="browser-new"
          role="button"
          accessibilityLabel="新建浏览器标签页"
          onPress={() => runtime.newTab()}
          hoverStyle={{ backgroundColor: color('dock-hover') }}
          style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="Plus" color={color('muted-foreground')} size={14} />
        </View>
      </View>

      <View
        style={{
          height: points('cp-control') + 8,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: 6,
          paddingHorizontal: 16,
          paddingBottom: 4,
        }}
      >
        <NavButton
          icon="ChevronLeft"
          label="后退"
          onPress={() => {
            if (active()?.url) webview?.goBack()
          }}
        />
        <NavButton
          icon="ChevronRight"
          label="前进"
          onPress={() => {
            if (active()?.url) webview?.goForward()
          }}
        />
        <NavButton
          icon="RotateCw"
          label="刷新"
          onPress={() => {
            if (active()?.url) webview?.reload()
          }}
        />
        <View style={{ flex: 1 }}>
          <TextField
            testID="browser-address"
            inputRef={(ref) => {
              addressRef = ref
            }}
            value={active()?.address ?? ''}
            placeholder="输入网址"
            onChange={editAddress}
            onSubmit={() => go(active()?.address ?? '')}
          />
        </View>
        <Button variant="outline" size="xs" testID="browser-go" onPress={() => go(active()?.address ?? '')}>
          <Text>前往</Text>
        </Button>
      </View>

      {active()?.error == null ? null : (
        <View style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: color('destructive') }}>{active()?.error ?? ''}</Text>
        </View>
      )}

      {active() === null || active()?.url === '' ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 13, lineHeight: 20, color: color('muted-foreground') }}>
            输入网址后在这里查看页面。agent 操控浏览器走外部 Chromium。
          </Text>
        </View>
      ) : (
        <WebView
          testID="browser-webview"
          ref={(ref) => {
            webview = ref
          }}
          src={active()?.url ?? ''}
          style={{ flex: 1, minHeight: 0 }}
          onLoadStart={(event) => {
            const id = runtime.activeId()
            if (id !== null) runtime.onLoadStart(id, event)
          }}
          onLoad={navigate}
          onNavigationStateChange={navigate}
          onError={(event) => fail(event.message)}
        />
      )}
    </View>
  )
}

function NavButton(props: { icon: Parameters<typeof Icon>[0]['name']; label: string; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('control-hover') }}
      style={{ width: 26, height: 26, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={props.icon} color={color('muted-foreground')} size={16} />
    </View>
  )
}
