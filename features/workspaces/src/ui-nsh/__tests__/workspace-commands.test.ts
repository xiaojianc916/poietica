import { expect, test } from 'bun:test'
import {
  canDeliverCurrent,
  canIsolateCurrent,
  type DeliverResult,
  deliverCurrentWorkspace,
  discardCurrentWorkspace,
  isolateCurrentWorkspace,
  type WorkspaceCommandHost,
  type WorkspaceEntry,
} from '../workspace-commands'

class FakeHost implements WorkspaceCommandHost {
  workspaces: WorkspaceEntry[] = [{ id: 'main', name: '主仓库', path: 'C:/repo', mode: 'local' }]
  currentId: string | null = 'main'
  calls: { method: string; params: Record<string, unknown> }[] = []
  reports: string[] = []
  refreshes = 0
  clears = 0
  deliverResult: DeliverResult = { applied: true }
  fail: Error | null = null

  current(): WorkspaceEntry | null {
    return this.workspaces.find((workspace) => workspace.id === this.currentId) ?? this.workspaces[0] ?? null
  }

  async request<T>(method: string, params: Record<string, unknown>): Promise<T> {
    this.calls.push({ method, params })
    if (this.fail !== null) throw this.fail
    if (method === 'workspaces.createIsolated') {
      const created: WorkspaceEntry = { id: 'iso-1', name: '主仓库 · 隔离', path: 'C:/wt', mode: 'isolated' }
      this.workspaces.push(created)
      return created as T
    }
    if (method === 'workspaces.deliver') return this.deliverResult as T
    if (method === 'workspaces.discard') {
      this.workspaces = this.workspaces.filter((workspace) => workspace.id !== params['workspaceId'])
      return {} as T
    }
    throw new Error(`unexpected ${method}`)
  }

  async refresh(): Promise<void> {
    this.refreshes += 1
  }

  select(workspaceId: string): void {
    this.currentId = workspaceId
  }

  clearSelection(): void {
    this.clears += 1
    this.currentId = null
  }

  report(message: string): void {
    this.reports.push(message)
  }
}

test('isolate creates a worktree from the current local project, refreshes and selects it', async () => {
  const host = new FakeHost()
  expect(canIsolateCurrent(host)).toBe(true)
  expect(canDeliverCurrent(host)).toBe(false)
  const created = await isolateCurrentWorkspace(host)
  expect(created?.id).toBe('iso-1')
  expect(host.calls).toEqual([{ method: 'workspaces.createIsolated', params: { sourceWorkspaceId: 'main' } }])
  expect(host.refreshes).toBe(1)
  expect(host.currentId).toBe('iso-1')
  expect(canIsolateCurrent(host)).toBe(false)
  expect(canDeliverCurrent(host)).toBe(true)
  /* 已经是隔离副本：再按一次是空操作，不重复建 worktree。 */
  expect(await isolateCurrentWorkspace(host)).toBeNull()
  expect(host.calls).toHaveLength(1)
})

test('isolate reports a failure and keeps the current local project', async () => {
  const host = new FakeHost()
  host.fail = new Error('not a git repository')
  expect(await isolateCurrentWorkspace(host)).toBeNull()
  expect(host.reports).toEqual(['创建隔离副本失败：not a git repository'])
  expect(host.currentId).toBe('main')
  expect(host.refreshes).toBe(0)
})

test('deliver uses the isolated workspace id and surfaces conflicts or failures', async () => {
  const host = new FakeHost()
  host.workspaces.push({ id: 'iso-1', name: '主仓库 · 隔离', path: 'C:/wt', mode: 'isolated' })
  host.currentId = 'iso-1'
  expect(await deliverCurrentWorkspace(host)).toBe(true)
  expect(host.calls).toEqual([{ method: 'workspaces.deliver', params: { workspaceId: 'iso-1' } }])
  host.deliverResult = { applied: false, reason: 'README.md 冲突' }
  expect(await deliverCurrentWorkspace(host)).toBe(false)
  expect(host.reports).toEqual(['交付失败：README.md 冲突'])
  host.fail = new Error('network down')
  expect(await deliverCurrentWorkspace(host)).toBe(false)
  expect(host.reports.at(-1)).toBe('交付失败：network down')
  /* 本地项目没有可交付的隔离补丁。 */
  host.currentId = 'main'
  host.fail = null
  expect(await deliverCurrentWorkspace(host)).toBe(false)
})

test('discard removes the isolated worktree, clears the selection and reloads the list', async () => {
  const host = new FakeHost()
  host.workspaces.push({ id: 'iso-1', name: '主仓库 · 隔离', path: 'C:/wt', mode: 'isolated' })
  host.currentId = 'iso-1'
  expect(await discardCurrentWorkspace(host)).toBe(true)
  expect(host.calls).toEqual([{ method: 'workspaces.discard', params: { workspaceId: 'iso-1' } }])
  expect(host.clears).toBe(1)
  expect(host.refreshes).toBe(1)
  expect(host.workspaces.map((workspace) => workspace.id)).toEqual(['main'])
  expect(await discardCurrentWorkspace(host)).toBe(false)
})
