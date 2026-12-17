import { Icon } from '@poietica/design-system/nsh'
import { effect, signal, Text, token, View } from 'nsh'
import { Terminal, type TerminalRef } from 'nsh/base'
import { LocalPty } from 'poietica-native'
import type { TerminalProcess, TerminalRuntime, TerminalTab } from './terminal-runtime'

export interface TerminalDockPanelProps {
  readonly runtime: TerminalRuntime
}

export function spawnLocalShell(cwd: string | null, cols: number, rows: number): TerminalProcess {
  const nativeId = LocalPty.open(cwd, cols, rows)
  return {
    write: (data) => {
      LocalPty.write(nativeId, data)
    },
    resize: (nextCols, nextRows) => {
      LocalPty.resize(nativeId, nextCols, nextRows)
    },
    poll: () => {
      const result = LocalPty.poll(nativeId)
      return { output: result.output, exited: result.exited, exitCode: result.exitCode ?? null }
    },
    close: () => {
      LocalPty.close(nativeId)
    },
  }
}

export function TerminalDockPanel(props: TerminalDockPanelProps) {
  const runtime = props.runtime
  const termRef = signal<TerminalRef | null>(null)
  const active = (): TerminalTab | null => runtime.active()

  effect(() => {
    if (runtime.tabs().length === 0) runtime.open()
  })

  effect(() => {
    const id = runtime.activeId()
    const ref = termRef()
    if (id !== null && ref !== null) runtime.attach(ref)
    return () => {
      if (ref !== null) runtime.detach(ref)
    }
  })

  return (
    <View testID="terminal-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View
        style={{
          height: 32,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 10,
          borderBottomWidth: 1,
          borderBottomColor: token('card-divider'),
        }}
      >
        <Each of={runtime.tabs()} key={(tab) => tab.id}>
          {(tab) => (
            <View
              testID={`terminal-tab-${tab().id}`}
              role="button"
              accessibilityLabel={tab().title}
              accessibilityState={{ selected: runtime.activeId() === tab().id }}
              onPress={() => runtime.select(tab().id)}
              hoverStyle={{ backgroundColor: token('dock-hover') }}
              style={{
                height: 24,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                borderRadius: 6,
                backgroundColor: runtime.activeId() === tab().id ? token('control-hover') : 'transparent',
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>{tab().title}</Text>
              <View
                testID={`terminal-close-${tab().id}`}
                role="button"
                accessibilityLabel={`关闭${tab().title}`}
                onPress={() => runtime.close(tab().id)}
                style={{ width: 14, height: 14, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="X" color={token('muted-foreground')} size={12} />
              </View>
            </View>
          )}
        </Each>
        <View style={{ flex: 1 }} />
        <View
          testID="terminal-new"
          role="button"
          accessibilityLabel="新建终端"
          onPress={() => runtime.open()}
          hoverStyle={{ backgroundColor: token('dock-hover') }}
          style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="Plus" color={token('muted-foreground')} size={14} />
        </View>
      </View>

      <View
        style={{
          flex: 1,
          minHeight: 0,
          backgroundColor: token('terminal-background'),
          paddingHorizontal: 10,
          paddingVertical: 6,
        }}
      >
        <Terminal
          ref={(ref) => termRef.set(ref)}
          accessibilityLabel={active()?.title ?? '终端'}
          fontSize={13}
          lineHeight={18}
          style={{ flex: 1, minHeight: 0 }}
          onData={(event) => runtime.writeInput(event.data)}
          onResize={(event) => runtime.resizeActive(event.cols, event.rows)}
        />
      </View>
    </View>
  )
}
