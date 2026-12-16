import { BrowserPage } from '@poietica/feature-browser/ui-nsh'
import { BrowserRuntime } from '@poietica/feature-browser/ui-nsh/runtime'
import { Dock } from '@poietica/workbench/nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 浏览器动态夹具：真实 BrowserPage + BrowserRuntime + workbench 右坞标签条；不导航，只验证每枚标签成为坞页签、独立地址草稿与聚焦请求。 */
function BrowserLiveApp() {
  const runtime = new BrowserRuntime()
  runtime.newTab()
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
          <View
            testID="browser-drive-toggle"
            role="button"
            onPress={() => {
              const id = runtime.activeId()
              if (id === null) return
              runtime.setDriven(runtime.driven() ? [] : [id])
            }}
            style={{ width: 120, height: 20 }}
          >
            <Text style={{ fontSize: 11 }}>切换 agent 驾驶</Text>
          </View>
          <Text testID="browser-report" style={{ width: 240, fontSize: 10, numberOfLines: 1 }}>
            {report()}
          </Text>
        </View>
        <If when={shown()} else={<View testID="browser-hidden" style={{ height: 20 }} />}>
          <Dock
            activeId={() => runtime.activeId()}
            offers={[{ id: 'browser', title: '浏览器', icon: 'Globe' }]}
            tabs={() =>
              runtime.tabs().map((tab) => ({
                id: tab.id,
                title: tab.title,
                icon: 'Globe' as const,
              }))
            }
            onClose={(id) => {
              runtime.close(id)
            }}
            onOpenOffer={() => {
              runtime.newTab()
            }}
            onSelect={(id) => {
              const previous = runtime.activeId()
              if (previous !== null && previous !== id) runtime.setEditing(previous, false)
              runtime.select(id)
            }}
          >
            {() => (
              <View style={{ flex: 1, minHeight: 0 }}>
                <BrowserPage
                  runtime={runtime}
                  onReport={(message, cause) => report.set(`${message}:${String(cause)}`)}
                />
              </View>
            )}
          </Dock>
        </If>
      </View>
    </Window>
  )
}

mount(BrowserLiveApp)
