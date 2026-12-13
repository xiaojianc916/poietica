import { color } from '@poietica/design-system/nsh'
import { Home, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { Sidebar } from '@poietica/feature-threads/ui-nsh'
import { WindowShell } from '@poietica/workbench/nsh'
import { effect } from 'nsh'
import { Scrollbar } from 'nsh/base'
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

  /* 全应用 5px 滚动条（Electron 的 overlay 滚动条）：悬停/滚动时出现，颜色走主题的 scrollbar-thumb。 */
  effect(() => {
    Scrollbar.setTheme({
      mode: 'hover',
      motion: { idle: 1200, enter: 120, exit: 120 },
      vertical: {
        style: { width: 5, backgroundColor: 'transparent' },
        thumbStyle: { width: 5, borderRadius: 999, backgroundColor: color('scrollbar-thumb') },
      },
      horizontal: {
        style: { height: 5, backgroundColor: 'transparent' },
        thumbStyle: { height: 5, borderRadius: 999, backgroundColor: color('scrollbar-thumb') },
      },
    })
    return () => Scrollbar.setTheme(null)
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
              draft={data.draft()}
              onDraftChange={(text) => data.setDraft(text)}
            />
          )
        }
      />
    </Window>
  )
}
