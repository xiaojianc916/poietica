import { BrowserPage } from '@poietica/feature-browser/ui-nsh'
import { BrowserRuntime } from '@poietica/feature-browser/ui-nsh/runtime'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 浏览器动态夹具：真实 BrowserPage + BrowserRuntime；不导航，只验证多标签、每标签地址与聚焦请求。 */
function BrowserLiveApp() {
  const runtime = new BrowserRuntime()
  const shown = signal(true)
  const report = signal('')
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 900, height: 620 }} restoreBounds={false}>
      <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
        <View style={{ height: 26, flexDirection: 'row', gap: 4, padding: 3, backgroundColor: '#e8e8e8ff' }}>
          <View
            testID="browser-toggle-panel"
            role="button"
            onPress={() => shown.update((value) => !value)}
            style={{ width: 120, height: 20 }}
          >
            <Text style={{ fontSize: 11 }}>切换浏览器面板</Text>
          </View>
          <View
            testID="browser-request-focus"
            role="button"
            onPress={() => runtime.focusAddress()}
            style={{ width: 120, height: 20 }}
          >
            <Text style={{ fontSize: 11 }}>触发聚焦地址栏</Text>
          </View>
          <Text testID="browser-report" style={{ width: 240, fontSize: 10, numberOfLines: 1 }}>
            {report()}
          </Text>
        </View>
        <If when={shown()} else={<View testID="browser-hidden" style={{ height: 20 }} />}>
          <View style={{ flex: 1, minHeight: 0 }}>
            <BrowserPage runtime={runtime} onReport={(message, cause) => report.set(`${message}:${String(cause)}`)} />
          </View>
        </If>
      </View>
    </Window>
  )
}

mount(BrowserLiveApp)
