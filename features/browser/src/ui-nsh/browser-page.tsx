import { Button, color, Icon, points, TextField } from '@poietica/design-system/nsh'
import { signal, Text, View, WebView, type WebViewNavigation, type WebViewRef } from 'nsh'

/*
 * 浏览器面板：地址栏 + 后退/前进/刷新 + WebView（只查看）。
 * agent 控浏览器走外部 Chromium（已定裁决），这里的页面只是给人看。
 */

export function BrowserPage() {
  const address = signal('')
  const current = signal('')
  const error = signal<string | null>(null)
  let webview: WebViewRef | undefined

  const go = (raw: string) => {
    const text = raw.trim()
    if (text === '') return
    const url = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text) ? text : `https://${text}`
    current.set(url)
    address.set(url)
    error.set(null)
  }

  const navigate = (event: WebViewNavigation) => {
    if (event.url !== '') {
      current.set(event.url)
      address.set(event.url)
    }
    error.set(null)
  }

  return (
    <View testID="browser-page" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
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
        <NavButton icon="ChevronLeft" label="后退" onPress={() => void webview?.goBack()} />
        <NavButton icon="ChevronRight" label="前进" onPress={() => void webview?.goForward()} />
        <NavButton icon="RotateCw" label="刷新" onPress={() => void webview?.reload()} />
        <View style={{ flex: 1 }}>
          <TextField
            testID="browser-address"
            value={address()}
            placeholder="输入网址"
            onChange={(value) => address.set(value)}
            onSubmit={() => go(address())}
          />
        </View>
        <Button variant="outline" size="xs" testID="browser-go" onPress={() => go(address())}>
          <Text>前往</Text>
        </Button>
      </View>

      {error() === null ? null : (
        <View style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: color('destructive') }}>{error()}</Text>
        </View>
      )}

      {current() === '' ? (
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
          src={current()}
          style={{ flex: 1, minHeight: 0 }}
          onLoad={navigate}
          onNavigationStateChange={navigate}
          onError={(event) => error.set(event.message)}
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
