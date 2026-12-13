import { color, Icon } from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'
import { Terminal, type TerminalRef } from 'nsh/base'

/*
 * 右坞「终端」：一条 PTY 会话的画面。
 *
 * 原版（features/terminal/src/ui/terminal-panel.tsx）的 PTY 由 Electron 主进程持有（terminal.* 契约，owner=host）。
 * nsh 外壳没有 Electron 主进程，而 nsh 的 process.spawn 不分配伪终端（只给管道）—— 所以这里用 cmd.exe 直连：
 * 键盘输入写 stdin、stdout/stderr 写进 Terminal 画面。几何、底色、光标与滚动照原版：整格铺满、
 * 底色读 --terminal-background、5px 滚动条由全应用 Scrollbar 主题统一。
 *
 * 已知差距（记在 refactor-log 的待决问题）：管道没有 TTY，交互式程序（vim、ssh 的密码提示）行为与真 PTY 不同；
 * 等到 nsh 侧有 ConPTY 宿主（或 nsh 补上 PTY 能力）再换。
 */

interface TerminalSession {
  readonly id: string
  readonly title: string
  readonly process: ReturnType<typeof process.spawn>
}

const counter = { value: 0 }

export function TerminalDockPanel() {
  const sessions = signal<readonly TerminalSession[]>([])
  const activeId = signal<string | null>(null)
  const termRef = signal<TerminalRef | null>(null)

  const active = (): TerminalSession | null => {
    const id = activeId()
    return id === null ? null : (sessions().find((session) => session.id === id) ?? null)
  }

  const open = (): void => {
    counter.value += 1
    const id = `terminal-${String(counter.value)}`
    const child = process.spawn('cmd.exe', [], { stdin: 'pipe' })
    const session: TerminalSession = { id, title: `终端 ${String(counter.value)}`, process: child }
    sessions.update((held) => [...held, session])
    activeId.set(id)
    /* 输出直写当前画面：nsh 的 Terminal 自带回滚缓冲，这里只负责把字节送进去。 */
    child.on('stdout', (text: string) => termRef()?.write(text))
    child.on('stderr', (text: string) => termRef()?.write(text))
    child.on('exit', (result: { code?: number | null }) => {
      const code = result.code ?? 0
      termRef()?.write(`\r\n[进程已退出，代码 ${String(code)}]\r\n`)
    })
  }

  const close = (id: string): void => {
    const target = sessions().find((session) => session.id === id)
    target?.process.kill()
    const held = sessions().filter((session) => session.id !== id)
    sessions.set(held)
    if (activeId() === id) activeId.set(held.at(-1)?.id ?? null)
  }

  /* 第一帧就开一条，与原版「坞停在终端这一格」一致。 */
  effect(() => {
    if (sessions().length === 0) open()
    return () => {
      for (const session of sessions()) session.process.kill()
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
        <Each of={sessions()} key={(session) => session.id}>
          {(session) => (
            <View
              testID={`terminal-tab-${session().id}`}
              role="button"
              accessibilityLabel={session().title}
              accessibilityState={{ selected: activeId() === session().id }}
              onPress={() => activeId.set(session().id)}
              hoverStyle={{ backgroundColor: color('dock-hover') }}
              style={{
                height: 24,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                borderRadius: 6,
                backgroundColor: activeId() === session().id ? color('control-hover') : 'transparent',
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>{session().title}</Text>
              <View
                testID={`terminal-close-${session().id}`}
                role="button"
                accessibilityLabel={`关闭${session().title}`}
                onPress={() => close(session().id)}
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
          onPress={open}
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
          onData={(event) => active()?.process.write(event.data)}
        />
      </View>
    </View>
  )
}
