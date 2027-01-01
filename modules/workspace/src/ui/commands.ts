import { errorMessageOf } from '@poietica/foundation'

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

export function canIsolate(workspace: WorkspaceEntry | null): boolean {
  return workspace !== null && workspace.mode !== 'isolated'
}

export function canDeliver(workspace: WorkspaceEntry | null): boolean {
  return workspace?.mode === 'isolated'
}

export async function isolateWorkspace(
  host: WorkspaceCommandHost,
  workspace: WorkspaceEntry | null,
): Promise<WorkspaceEntry | null> {
  if (workspace === null || !canIsolate(workspace)) return null
  try {
    const created = await host.request<WorkspaceEntry>('workspaces.createIsolated', { sourceWorkspaceId: workspace.id })
    await host.refresh()
    host.select(created.id)
    return created
  } catch (error) {
    host.report(`创建隔离副本失败：${errorMessageOf(error)}`)
    return null
  }
}

export async function deliverWorkspace(host: WorkspaceCommandHost, workspace: WorkspaceEntry | null): Promise<boolean> {
  if (workspace === null || !canDeliver(workspace)) return false
  try {
    const result = await host.request<DeliverResult>('workspaces.deliver', { workspaceId: workspace.id })
    if (!result.applied) {
      host.report(`交付失败：${result.reason}`)
      return false
    }
    return true
  } catch (error) {
    host.report(`交付失败：${errorMessageOf(error)}`)
    return false
  }
}

export async function discardWorkspace(host: WorkspaceCommandHost, workspace: WorkspaceEntry | null): Promise<boolean> {
  if (workspace === null || workspace.mode !== 'isolated') return false
  try {
    await host.request('workspaces.discard', { workspaceId: workspace.id })
    if (host.current()?.id === workspace.id) host.clearSelection()
    await host.refresh()
    return true
  } catch (error) {
    host.report(`丢弃隔离副本失败：${errorMessageOf(error)}`)
    return false
  }
}
