import { BrowserRuntime } from '@poietica/feature-browser/ui-nsh/runtime'
import { mount, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 浏览器运行时夹具：只挂 BrowserRuntime，把它关心的事实画成文字，验证导航状态/草稿保护/最近关闭环。 */
function BrowserRuntimeApp() {
  const runtime = new BrowserRuntime()
  const nav = (url: string, title: string, loading: boolean, canGoBack: boolean, canGoForward: boolean) => {
    const id = runtime.activeId()
    if (id !== null) runtime.onNavigation(id, { url, title, loading, canGoBack, canGoForward })
  }
  const buttons: readonly (readonly [string, string, () => void])[] = [
    [
      'probe-new',
      '新标签',
      () => {
        runtime.newTab()
      },
    ],
    [
      'probe-go-sample',
      '提交 sample',
      () => {
        const id = runtime.activeId()
        if (id !== null) runtime.go(id, 'example.org')
      },
    ],
    ['probe-nav-back', '导航可后退', () => nav('https://example.org/a', '页面 A', false, true, false)],
    ['probe-nav-forward', '导航可前进', () => nav('https://example.org/b', '页面 B', false, true, true)],
    [
      'probe-edit-start',
      '开始编辑',
      () => {
        const id = runtime.activeId()
        if (id !== null) {
          runtime.setEditing(id, true)
          runtime.setAddress(id, 'draft.example')
        }
      },
    ],
    ['probe-nav-during-edit', '编辑中导航', () => nav('https://example.org/redirect', '重定向结果', false, true, true)],
    [
      'probe-edit-end',
      '结束编辑',
      () => {
        const id = runtime.activeId()
        const tab = runtime.active()
        if (id !== null && tab !== null) {
          runtime.setEditing(id, false)
          runtime.setAddress(id, tab.url)
        }
      },
    ],
    [
      'probe-reload',
      '刷新',
      () => {
        const id = runtime.activeId()
        if (id !== null) runtime.reload(id)
      },
    ],
    [
      'probe-stop',
      '停止',
      () => {
        const id = runtime.activeId()
        if (id !== null) runtime.stop(id)
      },
    ],
    ['probe-close-active', '关闭当前', () => runtime.closeActive()],
    [
      'probe-reopen',
      '重开最近',
      () => {
        runtime.reopenClosed(0)
      },
    ],
  ]
  const tab = () => runtime.active()
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 900, height: 500 }} restoreBounds={false}>
      <View style={{ flex: 1, padding: 8, backgroundColor: '#ffffffff', gap: 4 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          <Each of={buttons} key={(item) => item[0]}>
            {(button) => (
              <View
                testID={button()[0]}
                role="button"
                onPress={() => button()[2]()}
                style={{ paddingHorizontal: 6, paddingVertical: 3, backgroundColor: '#e8e8e8ff', borderRadius: 4 }}
              >
                <Text style={{ fontSize: 11 }}>{button()[1]}</Text>
              </View>
            )}
          </Each>
        </View>
        <Text testID="probe-state" style={{ fontSize: 12 }}>
          {tab() === null
            ? 'no-tab'
            : `${tab()?.id ?? ''}|address=${tab()?.address ?? ''}|url=${tab()?.url ?? ''}|title=${tab()?.title ?? ''}|loading=${String(tab()?.loading)}|back=${String(tab()?.canGoBack)}|forward=${String(tab()?.canGoForward)}|editing=${String(tab()?.editing)}`}
        </Text>
        <Text testID="probe-recent" style={{ fontSize: 12 }}>
          {runtime
            .recentlyClosed()
            .map((item) => `${item.title}@${item.url}`)
            .join(';')}
        </Text>
      </View>
    </Window>
  )
}

mount(BrowserRuntimeApp)
