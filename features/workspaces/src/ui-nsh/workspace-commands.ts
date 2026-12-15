/*
 * 隔离副本三项（创建/交付/丢弃）的界面侧流程：从当前项目出发，调 Core 的 workspaces.*，刷新名单与当前项。
 * 纯逻辑、不依赖 nsh，外壳把 AppData 的方法适配成 WorkspaceCommandHost，Bun 测试可直接驱动。
 */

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

/** 为当前本地项目创建隔离 worktree；成功后名单刷新并切到新副本。 */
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

/** 把隔离副本相对基线的补丁应用到主仓库；冲突时把 Core 给的原因原样报出。 */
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

/** 丢弃当前隔离副本：Core 删 worktree 与记录，界面清掉当前选择后重读名单。 */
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
