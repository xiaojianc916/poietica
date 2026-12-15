import { spawnLocalShell, TerminalDockPanel } from '@poietica/feature-terminal/ui-nsh'
import { TerminalRuntime } from '@poietica/feature-terminal/ui-nsh/runtime'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 终端动态夹具：真实 cmd.exe 管道与 TerminalRuntime，只用于 NSH 测试标签持久化与开关动作。 */
function TerminalLiveApp() {
  const runtime = new TerminalRuntime(spawnLocalShell)
  const shown = signal(true)
  effect(() => () => runtime.dispose())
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
        <If when={shown()} else={<View testID="terminal-hidden" style={{ height: 20 }} />}>
          <TerminalDockPanel runtime={runtime} />
        </If>
      </View>
    </Window>
  )
}

mount(TerminalLiveApp)
