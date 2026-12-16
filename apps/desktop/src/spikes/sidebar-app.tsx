import { Sidebar } from '@poietica/feature-threads/ui-nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 侧栏夹具：两条线程 + 一个项目，菜单动作的结果写到屏幕上供测试断言。
 * 不走真实 Core：右键菜单是纯界面行为。
 */

function SidebarApp() {
  const last = signal('无动作')
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 320, height: 800 }} restoreBounds={false}>
      <View style={{ width: 280, height: 800 }}>
        <Sidebar
          workspaces={[
            { id: 'w1', name: 'poietica', exists: true },
            { id: 'w2', name: '其他项目', exists: true },
          ]}
          threads={[
            { id: 'a', title: '第一条对话', workspaceId: 'w1', archived: false, updatedAt: 100 },
            { id: 'b', title: '第二条对话', workspaceId: 'w1', archived: false, updatedAt: 200 },
            { id: 'c', title: '已归档对话', workspaceId: 'w1', archived: true, updatedAt: 300 },
            {
              id: 'd',
              title: '等待审批的对话',
              workspaceId: 'w1',
              archived: false,
              updatedAt: 400,
              state: 'awaiting',
              pendingInteraction: 'approval',
              origin: 'user',
              elapsed: '1 分钟前',
            },
            {
              id: 'e',
              title: '运行中的对话',
              workspaceId: 'w1',
              archived: false,
              updatedAt: 500,
              state: 'running',
              pendingInteraction: null,
              origin: 'user',
            },
            {
              id: 'f',
              title: '定时任务对话',
              workspaceId: 'w1',
              archived: false,
              updatedAt: 50,
              state: 'idle',
              pendingInteraction: null,
              origin: 'automation',
            },
            {
              id: 'g',
              title: '已完成未看对话',
              workspaceId: 'w1',
              archived: false,
              updatedAt: 60,
              state: 'idle',
              pendingInteraction: null,
              origin: 'user',
              doneUnread: true,
            },
          ]}
          activeThreadId={null}
          surface="home"
          automationCount={() => 2}
          onOpenThread={(threadId) => last.set(`open ${threadId}`)}
          onNewThread={() => last.set('new')}
          onRename={(threadId, title) => last.set(`rename ${threadId} ${title}`)}
          onSetPinned={(threadId, pinned) => last.set(`pin ${threadId} ${String(pinned)}`)}
          onArchive={(threadId) => last.set(`archive ${threadId}`)}
          onDelete={(threadId) => last.set(`delete ${threadId}`)}
          onCreateThreadIn={(workspaceId) => last.set(`new-in ${workspaceId}`)}
          onRemoveWorkspace={(workspaceId) => last.set(`remove-workspace ${workspaceId}`)}
        />
      </View>
      <Text testID="last-action" style={{ position: 'absolute', top: 0, left: 290, fontSize: 12 }}>
        {last()}
      </Text>
    </Window>
  )
}

mount(SidebarApp)
