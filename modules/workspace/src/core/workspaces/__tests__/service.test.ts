import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { openDatabase } from '@poietica/storage/sqlite'
import { fakeClock, tempDir } from '@poietica/testing/core'
import type { WorkspaceRemoved } from '../../../services/workspaces'
import { migrations } from '../migrations'
import { createWorkspacesRepository } from '../repository'
import { createWorkspacesService } from '../service'

async function make() {
  const db = openDatabase(':memory:')
  for (const m of migrations) db.forModule('workspaces').exec(m.sql)
  const clock = fakeClock()
  const root = await tempDir('ws-')
  const changed: number[] = []
  const removed: WorkspaceRemoved[] = []
  const service = createWorkspacesService({
    repo: createWorkspacesRepository(db.forModule('workspaces')),
    clock,
    emitChanged: () => {
      changed.push(1)
    },
    transaction: (fn) => fn(),
    onRemoved: (e) => {
      removed.push(e)
    },
    fs: {
      isDirectory: (p) => fs.existsSync(p) && fs.statSync(p).isDirectory(),
    },
  })
  return { service, clock, root, changed, removed, db }
}

function appErrorOf(action: () => unknown): AppError | null {
  try {
    action()
    return null
  } catch (error) {
    return error instanceof AppError ? error : null
  }
}

describe('workspaces 服务', () => {
  test('同一目录以不同大小写 add 两次 → 返回同一 id，last_opened_at 被更新', async () => {
    const { service, clock, root, db } = await make()
    const dir = path.join(root.path, 'Proj')
    await fs.promises.mkdir(dir, { recursive: true })
    const a = service.add(dir)
    clock.advance(1000)
    const b = service.add(dir.toUpperCase())
    expect(b.id).toBe(a.id)
    expect(b.lastOpenedAt).toBeGreaterThan(a.lastOpenedAt)
    expect(a).toMatchObject({
      mode: 'local',
      sourceWorkspaceId: null,
      repositoryRoot: null,
      from: null,
      baseCommit: null,
      branch: null,
    })
    expect(service.list().length).toBe(1)
    db.close()
    await root.dispose()
  })

  test('add 一个文件路径 → workspaces.not_a_directory', async () => {
    const { service, root, db } = await make()
    const file = path.join(root.path, 'a.txt')
    fs.writeFileSync(file, 'x')
    expect(appErrorOf(() => service.add(file))?.code).toBe('workspaces.not_a_directory')
    db.close()
    await root.dispose()
  })

  test('移除本地工作区只删记录，目录与其中文件保留', async () => {
    const { service, removed, root, db } = await make()
    const dir = path.join(root.path, 'keep')
    await fs.promises.mkdir(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'file.txt'), 'important')
    const ws = service.add(dir)
    await service.remove(ws.id)
    expect(fs.existsSync(dir)).toBe(true)
    expect(fs.readFileSync(path.join(dir, 'file.txt'), 'utf8')).toBe('important')
    expect(removed).toEqual([{ workspaceId: ws.id, path: dir }])
    db.close()
    await root.dispose()
  })

  test('requireUsable 一个目录已被删掉的工作区 → workspaces.directory_missing', async () => {
    const { service, root, db } = await make()
    const dir = path.join(root.path, 'temp')
    await fs.promises.mkdir(dir, { recursive: true })
    const ws = service.add(dir)
    fs.rmdirSync(dir)
    expect(appErrorOf(() => service.requireUsable(ws.id))?.code).toBe('workspaces.directory_missing')
    db.close()
    await root.dispose()
  })

  test('重命名本地工作区；工作树工作区由对话管理，拒绝改名和删除', async () => {
    const { service, root, db } = await make()
    const dir = path.join(root.path, 'named')
    await fs.promises.mkdir(dir, { recursive: true })
    const ws = service.add(dir, '旧名字')
    expect(service.rename(ws.id, '新名字').name).toBe('新名字')
    const repo = createWorkspacesRepository(db.forModule('workspaces'))
    repo.insert({
      id: 'wt-1',
      path: path.join(root.path, 'wt-1'),
      pathKey: path.join(root.path, 'wt-1').toLowerCase(),
      name: 'feature',
      createdAt: 0,
      lastOpenedAt: 0,
      mode: 'worktree',
      sourceWorkspaceId: ws.id,
      repositoryRoot: dir,
      from: null,
      baseCommit: 'a'.repeat(40),
      branch: 'feature',
    })
    expect(appErrorOf(() => service.rename('wt-1', 'x'))?.code).toBe('workspaces.worktree_managed')
    let removeCode: string | undefined
    try {
      await service.remove('wt-1')
    } catch (error) {
      removeCode = error instanceof AppError ? error.code : undefined
    }
    expect(removeCode).toBe('workspaces.worktree_managed')
    db.close()
    await root.dispose()
  })
})
