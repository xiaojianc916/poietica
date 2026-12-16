import { color, Icon } from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'
import { Terminal, type TerminalRef } from 'nsh/base'
import { LocalPty } from 'poietica-native'
import type { TerminalProcess, TerminalRuntime, TerminalTab } from './terminal-runtime'

/*
 * 右坞「终端」：一条 PTY 会话的画面。
 *
 * 进程、标签与每条标签的回滚缓冲归 TerminalRuntime（随应用存活，切坞/换标签都不丢）；
 * 这里只画标签条与当前这一枚 Terminal 画面。几何、底色、光标与滚动照原版：整格铺满、
 * 底色读 --terminal-background、5px 滚动条由全应用 Scrollbar 主题统一。
 * 进程是 poietica-native 的 ConPTY 会话（真正伪终端，不再走 process.spawn 管道）。
 */

export interface TerminalDockPanelProps {
  readonly runtime: TerminalRuntime
}

/** 外壳启动本地 shell 的唯一入口：poietica-native LocalPty（Windows ConPTY）。 */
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

  /* 第一帧就开一条，与原版「坞停在终端这一格」一致；已有会话（例如快捷键先开过）就不再开。 */
  effect(() => {
    if (runtime.tabs().length === 0) runtime.open()
  })

  /* 面板挂上、切标签或关闭当前标签后：把运行时的当前缓冲回放到唯一的 Terminal 画面。 */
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
      {/* 条：一条终端一枚药丸，右端加号开新终端。 */}
      <View
        style={{
          height: 32,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 10,
          borderBottomWidth: 1,
          borderBottomColor: color('card-divider'),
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
              hoverStyle={{ backgroundColor: color('dock-hover') }}
              style={{
                height: 24,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                borderRadius: 6,
                backgroundColor: runtime.activeId() === tab().id ? color('control-hover') : 'transparent',
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>{tab().title}</Text>
              <View
                testID={`terminal-close-${tab().id}`}
                role="button"
                accessibilityLabel={`关闭${tab().title}`}
                onPress={() => runtime.close(tab().id)}
                style={{ width: 14, height: 14, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="X" color={color('muted-foreground')} size={12} />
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
          hoverStyle={{ backgroundColor: color('dock-hover') }}
          style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="Plus" color={color('muted-foreground')} size={14} />
        </View>
      </View>

      {/* 画面：整格铺满，底色是终端自己的（--terminal-background），滚动条走全应用主题。 */}
      <View
        style={{
          flex: 1,
          minHeight: 0,
          backgroundColor: color('terminal-background'),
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
