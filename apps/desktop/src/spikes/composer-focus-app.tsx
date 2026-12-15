import { Composer } from '@poietica/feature-composer/ui-nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 输入器聚焦夹具：真实 Composer，按钮递增 focusRequest，回车提交只在编辑器真有焦点时才会发生。 */
function ComposerFocusApp() {
  const focusRequest = signal(0)
  const sent = signal('')
  return (
    <Window
      id="main"
      title="Composer focus"
      frame="none"
      defaultSize={{ width: 820, height: 360 }}
      restoreBounds={false}
    >
      <View style={{ padding: 24, gap: 12 }}>
        <View
          testID="composer-focus-request"
          role="button"
          onPress={() => focusRequest.update((value) => value + 1)}
          style={{ height: 24, width: 160, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>触发聚焦输入框命令</Text>
        </View>
        <Composer workspaceName="poietica" focusRequest={() => focusRequest()} onSubmit={(text) => sent.set(text)} />
        <Text testID="composer-focus-sent">{`sent: ${sent()}`}</Text>
      </View>
    </Window>
  )
}

mount(ComposerFocusApp)
