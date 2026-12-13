import { Home, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { Sidebar } from '@poietica/feature-threads/ui-nsh'
import { WindowShell } from '@poietica/workbench/nsh'
import { effect } from 'nsh'
import { Window } from 'nsh/desktop'
import { AppData } from './app-data'

/*
 * 应用装配：只把宿主数据接到各功能自己的界面入口上。
 * 外壳/首页/时间线/输入器的实现都在各自的包里，这里不再摆实现。
 */

export function PoieticaApp() {
  const data = new AppData()

  effect(() => {
    void data.start()
    return () => data.dispose()
  })

  const active = () => (data.activeThreadId() === null ? null : data.session())

  return (
    <Window
      id="main"
      title="Poietica"
      frame="none"
      defaultSize={{ width: 1280, height: 800 }}
      minSize={{ width: 960, height: 600 }}
      restoreBounds={false}
    >
      <WindowShell
        sidebar={
          <Sidebar
            workspaces={data.workspaces()}
            threads={data.threads()}
            activeThreadId={data.activeThreadId()}
            onOpenThread={(threadId) => void data.openThread(threadId)}
            onNewThread={() => void data.closeThread()}
          />
        }
        main={
          active() === null ? (
            <Home
              providerConfigured={data.providers().map((provider) => provider.configured)}
              workspaceName={data.currentWorkspace()?.name ?? null}
              onSend={(text) => void data.startThread(text)}
            />
          ) : (
            <ThreadView
              session={active()}
              title={data.activeThread()?.title ?? '新对话'}
              workspaceName={data.currentWorkspace()?.name ?? null}
              error={data.error()}
            />
          )
        }
      />
    </Window>
  )
}
