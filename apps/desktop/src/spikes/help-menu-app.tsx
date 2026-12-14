import { Sidebar } from '@poietica/feature-threads/ui-nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 帮助菜单夹具：侧栏 + 四条菜单动作的结果写在屏幕上，供测试断言。
 *
 * 不走真实 Core、也不真的开更新器：菜单是纯界面行为，动作只回话。
 * 视口照真实侧栏宽度（280）与常见窗口高度，菜单从底部朝上开。
 */

function HelpMenuApp() {
  const last = signal('无动作')
  const phase = signal<'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'disabled' | 'error'>('idle')

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 320, height: 800 }} restoreBounds={false}>
      <View style={{ width: 280, height: 800 }}>
        <Sidebar
          workspaces={[{ id: 'w1', name: 'poietica', exists: true }]}
          threads={[{ id: 'a', title: '第一条对话', workspaceId: 'w1', archived: false }]}
          activeThreadId={null}
          surface="home"
          onOpenThread={() => undefined}
          onNewThread={() => undefined}
          docsUrl="https://github.com/xiaojianc916/poietica/tree/main/docs"
          repositoryUrl="https://github.com/xiaojianc916/poietica"
          updatePhase={() => phase()}
          onCheckUpdate={() => last.set('check-update')}
          onOpenDevtools={() => last.set('devtools')}
          onOpenUrl={(url) => last.set(`open ${url}`)}
        />
      </View>
      <Text testID="last-action" style={{ position: 'absolute', top: 0, left: 290, fontSize: 12 }}>
        {last()}
      </Text>
      <Text
        testID="set-checking"
        role="button"
        onPress={() => phase.set('checking')}
        style={{ position: 'absolute', top: 20, left: 290, fontSize: 12 }}
      >
        变检查中
      </Text>
    </Window>
  )
}

mount(HelpMenuApp)
