import { spawnLocalShell, TerminalDockPanel } from '@poietica/feature-terminal/ui-nsh'
import { TerminalRuntime } from '@poietica/feature-terminal/ui-nsh/runtime'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 终端动态夹具：真实 ConPTY 与 TerminalRuntime，验证标签持久化、开关动作与真实 shell 输入输出。 */
function TerminalLiveApp() {
  const runtime = new TerminalRuntime(spawnLocalShell)
  const shown = signal(true)
  const output = signal('')
  effect(() => () => runtime.dispose())
  effect(() => {
    const timer = setInterval(() => {
      const id = runtime.activeId()
      output.set(id === null ? '' : runtime.outputOf(id).slice(-600))
    }, 80)
    return () => clearInterval(timer)
  })
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 900, height: 600 }} restoreBounds={false}>
      <View style={{ flex: 1, minHeight: 0 }}>
        <View
          testID="terminal-toggle-panel"
          role="button"
          onPress={() => shown.update((value) => !value)}
          style={{ height: 24, flexShrink: 0, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>切换终端面板</Text>
        </View>
        <View style={{ height: 24, flexShrink: 0, flexDirection: 'row', gap: 4, backgroundColor: '#f0f0f0ff' }}>
          <View
            testID="terminal-send-echo"
            role="button"
            onPress={() => runtime.writeInput('echo POIETICA_PTY_OK\r')}
            style={{ width: 110, height: 22 }}
          >
            <Text style={{ fontSize: 11 }}>发送 echo</Text>
          </View>
          <View
            testID="terminal-send-exit"
            role="button"
            onPress={() => runtime.writeInput('exit\r')}
            style={{ width: 110, height: 22 }}
          >
            <Text style={{ fontSize: 11 }}>发送 exit</Text>
          </View>
          <View
            testID="terminal-resize"
            role="button"
            onPress={() => runtime.resizeActive(80, 24)}
            style={{ width: 110, height: 22 }}
          >
            <Text style={{ fontSize: 11 }}>调整尺寸</Text>
          </View>
        </View>
        <Text testID="terminal-probe-output" style={{ height: 18, fontSize: 10, numberOfLines: 1, color: '#555555' }}>
          {`OUT:${output()}`}
        </Text>
        <If when={shown()} else={<View testID="terminal-hidden" style={{ height: 20 }} />}>
          <TerminalDockPanel runtime={runtime} />
        </If>
      </View>
    </Window>
  )
}

mount(TerminalLiveApp)
