import { Sidebar, type SidebarThread, type SidebarWorkspace } from '@poietica/feature-conversation/ui/sidebar'
import { mount } from 'nsh'

function noop(): void {}

const WORKSPACES: readonly SidebarWorkspace[] = Array.from({ length: 8 }, (_, index) => ({
  id: `ws-${index}`,
  name: `工作区 ${index + 1}`,
}))

const THREADS: readonly SidebarThread[] = Array.from({ length: 1200 }, (_, index) => ({
  id: `t${index}`,
  title: `会话 ${index} · 基准`,
  workspaceId: `ws-${index % WORKSPACES.length}`,
  archived: false,
  pinned: index % 97 === 0,
  updatedAt: 1_800_000_000_000 - index * 1000,
  state: index % 7 === 0 && index > 0 ? 'running' : 'idle',
  pendingInteraction: index % 11 === 0 && index > 0 ? 'approval' : null,
  origin: index % 13 === 0 ? 'automation' : 'user',
  doneUnread: index % 17 === 0,
  elapsed: `${index % 59} 分钟前`,
}))

function BenchSidebar() {
  return (
    <Sidebar
      workspaces={WORKSPACES}
      threads={THREADS}
      activeThreadId="t0"
      activeWorkspaceId="ws-0"
      surface="home"
      automationCount={() => 3}
      onOpenThread={noop}
      onNewThread={noop}
      onSelectWorkspace={noop}
      onAddWorkspace={noop}
      onCreateThreadIn={noop}
      onRemoveWorkspace={noop}
      onRename={noop}
      onSetPinned={noop}
      onArchive={noop}
      onDelete={noop}
    />
  )
}

mount(BenchSidebar)
