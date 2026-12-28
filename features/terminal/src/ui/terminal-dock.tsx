import { Button } from '@poietica/design-system'
import { effect, signal, Text, token, View } from 'nsh'
import { Terminal, type TerminalPalette, type TerminalRef } from 'nsh/base'
import { LocalPty } from 'poietica-native'
import type { TerminalTab } from './terminal-model'
import type { TerminalProcess, TerminalRuntime } from './terminal-runtime'

export interface TerminalDockPanelProps {
  readonly runtime: TerminalRuntime
  readonly visible: () => boolean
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

function terminalPalette(): TerminalPalette {
  return {
    foreground: token('terminal-foreground'),
    background: token('terminal-background'),
    ansi: [
      token('terminal-ansi-black'),
      token('terminal-ansi-red'),
      token('terminal-ansi-green'),
      token('terminal-ansi-yellow'),
      token('terminal-ansi-blue'),
      token('terminal-ansi-magenta'),
      token('terminal-ansi-cyan'),
      token('terminal-ansi-white'),
      token('terminal-ansi-bright-black'),
      token('terminal-ansi-bright-red'),
      token('terminal-ansi-bright-green'),
      token('terminal-ansi-bright-yellow'),
      token('terminal-ansi-bright-blue'),
      token('terminal-ansi-bright-magenta'),
      token('terminal-ansi-bright-cyan'),
      token('terminal-ansi-bright-white'),
    ],
  }
}

export function TerminalDockPanel(props: TerminalDockPanelProps) {
  const runtime = props.runtime
  const hasTabs = (): boolean => runtime.tabs().length > 0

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
        <View testID="terminal-panes" style={{ flex: 1, minHeight: 0 }}>
          <Each of={runtime.tabs()} key={(tab) => tab.id}>
            {(tab) => <TerminalPane runtime={runtime} tab={tab()} visible={props.visible} />}
          </Each>
        </View>
      </If>
    </View>
  )
}

function TerminalPane(props: {
  readonly runtime: TerminalRuntime
  readonly tab: TerminalTab
  readonly visible: () => boolean
}) {
  const termRef = signal<TerminalRef | null>(null)
  const tabId = props.tab.id

  effect(() => {
    const node = termRef()
    if (node === null) return
    props.runtime.bindRef(tabId, node)
    return () => props.runtime.unbindRef(tabId, node)
  })

  effect(() => {
    const request = props.runtime.focusRequest()
    const node = termRef()
    if (request === 0 || node === null) return
    if (props.runtime.activeId() !== tabId || !props.visible()) return
    node.focus()
  })

  return (
    <View
      testID={`terminal-pane-${tabId}`}
      style={{
        flex: 1,
        minHeight: 0,
        display: props.runtime.activeId() === tabId ? 'flex' : 'none',
        backgroundColor: token('terminal-background'),
        paddingHorizontal: 10,
        paddingVertical: 6,
      }}
    >
      <Terminal
        ref={(node) => termRef.set(node ?? null)}
        accessibilityLabel={props.tab.title}
        fontSize={13}
        lineHeight={18}
        palette={terminalPalette()}
        style={{ flex: 1, minHeight: 0 }}
        onData={(event) => props.runtime.writeInput(tabId, event.data)}
        onResize={(event) => props.runtime.resize(tabId, event.cols, event.rows)}
        onTitleChange={(event) => props.runtime.setProgramTitle(tabId, event.title)}
      />
    </View>
  )
}
