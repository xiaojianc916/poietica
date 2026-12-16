import { BrowserPage } from '@poietica/feature-browser/ui-nsh'
import { BrowserRuntime } from '@poietica/feature-browser/ui-nsh/runtime'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 浏览器拾取夹具：真实 BrowserRuntime + BrowserPage。
 * 调试钮按当前拾取租约模拟页面回传（正确 token / 过期 token），验证运行时校验、拾取态清空与结果载荷。
 */

function BrowserPickApp() {
  const runtime = new BrowserRuntime()
  const picked = signal('')
  const reported = signal('')
  const submit = (badToken: boolean): void => {
    const command = runtime.pickCommand()
    if (command === null || command.mode !== 'start') return
    const result = runtime.receivePickMessage(
      command.tabId,
      JSON.stringify({
        token: badToken ? 'stale-token' : command.token,
        kind: 'submitted',
        submission: 'attach',
        elementType: 'button',
        comment: '看一下',
        report: '# 所选元素\n正文',
      }),
    )
    if (result !== null) {
      picked.set(
        `${result.submission}|${result.elementType}|${result.comment}|${result.report.includes('# 所选元素') ? 'report' : 'no-report'}`,
      )
    }
  }
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 900, height: 620 }} restoreBounds={false}>
      <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
        <View style={{ height: 30, flexDirection: 'row', gap: 6, padding: 4, alignItems: 'center' }}>
          <View
            testID="pick-nav"
            role="button"
            onPress={() => {
              const id = runtime.activeId() ?? runtime.newTab()
              runtime.go(id, 'about:blank')
            }}
            style={{ width: 90, height: 20, backgroundColor: '#e8e8e8ff' }}
          >
            <Text style={{ fontSize: 11 }}>打开空白页</Text>
          </View>
          <View
            testID="pick-stale"
            role="button"
            onPress={() => submit(true)}
            style={{ width: 80, height: 20, backgroundColor: '#e8e8e8ff' }}
          >
            <Text style={{ fontSize: 11 }}>过期消息</Text>
          </View>
          <View
            testID="pick-submit"
            role="button"
            onPress={() => submit(false)}
            style={{ width: 80, height: 20, backgroundColor: '#e8e8e8ff' }}
          >
            <Text style={{ fontSize: 11 }}>提交结果</Text>
          </View>
          <Text testID="pick-state" style={{ fontSize: 11 }}>
            {`picking=${runtime.pickingTabId() ?? '-'}`}
          </Text>
          <Text testID="pick-picked" style={{ fontSize: 11 }}>
            {picked()}
          </Text>
          <Text testID="pick-reported" style={{ fontSize: 11 }}>
            {reported()}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <BrowserPage
            runtime={runtime}
            onPickElement={(element) => {
              picked.set(`${element.submission}|${element.elementType}|${element.comment}|report`)
            }}
            onReport={(message) => reported.set(message)}
          />
        </View>
      </View>
    </Window>
  )
}

mount(BrowserPickApp)
