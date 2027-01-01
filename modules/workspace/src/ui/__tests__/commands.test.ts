import { describe, expect, test } from 'bun:test'
import {
  deliverWorkspace,
  discardWorkspace,
  isolateWorkspace,
  type WorkspaceCommandHost,
  type WorkspaceEntry,
} from '../commands'

const local: WorkspaceEntry = { id: 'local-1', name: 'repo', path: 'D:/repo', mode: 'local' }
const isolated: WorkspaceEntry = {
  id: 'iso-1',
  name: 'repo（隔离）',
  path: 'D:/data/worktrees/iso-1',
  mode: 'isolated',
}

function setup(current: WorkspaceEntry | null, respond: (method: string, params: Record<string, unknown>) => unknown) {
  const requests: { method: string; params: Record<string, unknown> }[] = []
  const state = { refreshed: 0, selected: [] as string[], cleared: 0, reports: [] as string[] }
  const host: WorkspaceCommandHost = {
    current: () => current,
    request: async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
      requests.push({ method, params })
      return respond(method, params) as T
    },
    refresh: async () => {
      state.refreshed += 1
    },
    select: (workspaceId) => {
      state.selected.push(workspaceId)
    },
    clearSelection: () => {
      state.cleared += 1
    },
    report: (message) => {
      state.reports.push(message)
    },
  }
  return { host, requests, state }
}

describe('工作区隔离命令', () => {
  test('对指定本地工作区创建隔离副本，创建后选中新工作区', async () => {
    const created: WorkspaceEntry = { id: 'iso-2', name: 'repo（隔离）', path: 'D:/wt/iso-2', mode: 'isolated' }
    const { host, requests, state } = setup(null, () => created)
    expect(await isolateWorkspace(host, local)).toEqual(created)
    expect(requests).toEqual([{ method: 'workspaces.createIsolated', params: { sourceWorkspaceId: local.id } }])
    expect(state.selected).toEqual([created.id])
    expect(state.refreshed).toBe(1)
    expect(state.reports).toEqual([])
  })

  test('隔离工作区不能再创建隔离副本', async () => {
    const { host, requests } = setup(isolated, () => isolated)
    expect(await isolateWorkspace(host, isolated)).toBeNull()
    expect(requests).toHaveLength(0)
  })

  test('对非当前隔离工作区交付，使用被点击工作区的 id', async () => {
    const { host, requests, state } = setup(local, () => ({ applied: true }))
    expect(await deliverWorkspace(host, isolated)).toBe(true)
    expect(requests).toEqual([{ method: 'workspaces.deliver', params: { workspaceId: isolated.id } }])
    expect(state.reports).toEqual([])
  })

  test('交付冲突返回 false 并显示原因', async () => {
    const { host, state } = setup(local, () => ({ applied: false, reason: '目标工作区存在未提交修改' }))
    expect(await deliverWorkspace(host, isolated)).toBe(false)
    expect(state.reports).toEqual(['交付失败：目标工作区存在未提交修改'])
  })

  test('丢弃非当前隔离工作区不清除当前选择；丢弃当前隔离工作区时清除选择', async () => {
    const other = setup(local, () => ({}))
    expect(await discardWorkspace(other.host, isolated)).toBe(true)
    expect(other.requests).toEqual([{ method: 'workspaces.discard', params: { workspaceId: isolated.id } }])
    expect(other.state.cleared).toBe(0)
    expect(other.state.refreshed).toBe(1)

    const current = setup(isolated, () => ({}))
    expect(await discardWorkspace(current.host, isolated)).toBe(true)
    expect(current.state.cleared).toBe(1)
  })

  test('本地工作区不能交付或丢弃，缺少目标时不发请求', async () => {
    const { host, requests } = setup(local, () => ({}))
    expect(await deliverWorkspace(host, local)).toBe(false)
    expect(await deliverWorkspace(host, null)).toBe(false)
    expect(await discardWorkspace(host, local)).toBe(false)
    expect(await discardWorkspace(host, null)).toBe(false)
    expect(requests).toHaveLength(0)
  })
})
