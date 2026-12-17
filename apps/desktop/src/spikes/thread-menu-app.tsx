import { ThreadTitleMenu } from '@poietica/feature-conversation/ui-nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 对话页头菜单夹具：只画 ThreadTitleMenu 与动作回执，不走 Core。
 * 视口给 520 宽，标题菜单从 24 的页头内缩开始，弹层朝下开。
 */

function ThreadMenuApp() {
  const title = signal('入口页排版与项目引用')
  const pinned = signal(false)
  const last = signal('无动作')
  const renameRequest = signal(0)
  const titling = signal(false)

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 520, height: 260 }} restoreBounds={false}>
      <View style={{ width: 520, height: 260, padding: 24, gap: 16 }}>
        <View style={{ height: 40, flexDirection: 'row', alignItems: 'center' }}>
          <ThreadTitleMenu
            title={title()}
            pinned={pinned()}
            sessionId="omp-session-1"
            onRename={(next) => {
              title.set(next)
              last.set(`rename ${next}`)
            }}
            onSetPinned={(next) => {
              pinned.set(next)
              last.set(`pin ${String(next)}`)
            }}
            onExport={() => last.set('export')}
            onShare={() => last.set('share')}
            onCopySessionId={() => last.set('copy-session')}
            onCreateAutomation={() => last.set('automation')}
            renameRequest={() => renameRequest()}
            titling={() => titling()}
          />
        </View>
        <Text testID="thread-title-now" style={{ fontSize: 14, lineHeight: 20 }}>
          {title()}
        </Text>
        <Text testID="thread-title-last" style={{ fontSize: 12, lineHeight: 16 }}>
          {last()}
        </Text>
        <View
          testID="thread-menu-request-rename"
          role="button"
          onPress={() => renameRequest.update((value) => value + 1)}
          style={{ height: 24, width: 140, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>触发重命名命令</Text>
        </View>
        <View
          testID="thread-menu-titling-toggle"
          role="button"
          onPress={() => titling.set(!titling())}
          style={{ height: 24, width: 140, backgroundColor: '#e8e8e8ff' }}
        >
          <Text testID="thread-menu-titling-state" style={{ fontSize: 12 }}>
            {titling() ? 'titling=on' : 'titling=off'}
          </Text>
        </View>
      </View>
    </Window>
  )
}

mount(ThreadMenuApp)
