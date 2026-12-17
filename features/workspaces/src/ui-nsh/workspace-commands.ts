export interface WorkspaceEntry {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly mode?: 'local' | 'isolated'
}

export interface WorkspaceCommandHost {
  current(): WorkspaceEntry | null
  request<T>(method: string, params: Record<string, unknown>): Promise<T>
  refresh(): Promise<void>
  select(workspaceId: string): void
  clearSelection(): void
  report(message: string): void
}

export type DeliverResult = { readonly applied: true } | { readonly applied: false; readonly reason: string }

export function canIsolateCurrent(host: WorkspaceCommandHost): boolean {
  const workspace = host.current()
  return workspace !== null && workspace.mode !== 'isolated'
}

export function canDeliverCurrent(host: WorkspaceCommandHost): boolean {
  return host.current()?.mode === 'isolated'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function isolateCurrentWorkspace(host: WorkspaceCommandHost): Promise<WorkspaceEntry | null> {
  const workspace = host.current()
  if (workspace === null || workspace.mode === 'isolated') return null
  try {
    const created = await host.request<WorkspaceEntry>('workspaces.createIsolated', { sourceWorkspaceId: workspace.id })
    await host.refresh()
    host.select(created.id)
    return created
  } catch (error) {
    host.report(`创建隔离副本失败：${messageOf(error)}`)
    return null
  }
}

export async function deliverCurrentWorkspace(host: WorkspaceCommandHost): Promise<boolean> {
  const workspace = host.current()
  if (workspace?.mode !== 'isolated') return false
  try {
    const result = await host.request<DeliverResult>('workspaces.deliver', { workspaceId: workspace.id })
    if (!result.applied) {
      host.report(`交付失败：${result.reason}`)
      return false
    }
    return true
  } catch (error) {
    host.report(`交付失败：${messageOf(error)}`)
    return false
  }
}

export async function discardCurrentWorkspace(host: WorkspaceCommandHost): Promise<boolean> {
  const workspace = host.current()
  if (workspace?.mode !== 'isolated') return false
  try {
    await host.request('workspaces.discard', { workspaceId: workspace.id })
    host.clearSelection()
    await host.refresh()
    return true
  } catch (error) {
    host.report(`丢弃隔离副本失败：${messageOf(error)}`)
    return false
  }
}
