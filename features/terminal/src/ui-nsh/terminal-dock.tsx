import { Button } from '@poietica/design-system/nsh'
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
  const hasTabs = (): boolean => runtime.tabs().length > 0

  effect(() => {
    const id = runtime.activeId()
    const ref = termRef()
    if (id !== null && ref !== null) runtime.attach(ref)
    return () => {
      if (ref !== null) runtime.detach(ref)
    }
  })

  return (
    <View
      testID="terminal-dock"
      style={{
        flex: 1,
        minHeight: 0,
        flexDirection: 'column',
        backgroundColor: token('terminal-background'),
      }}
    >
      <If
        when={hasTabs()}
        else={
          <View
            testID="terminal-empty"
            style={{
              flex: 1,
              minHeight: 0,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              paddingHorizontal: 24,
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>没有打开的终端</Text>
            <Button testID="terminal-empty-new" variant="soft" size="xs" onPress={() => runtime.open()}>
              <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>新建终端</Text>
            </Button>
          </View>
        }
      >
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
      </If>
    </View>
  )
}
