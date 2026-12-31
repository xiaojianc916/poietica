import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { openDatabase } from '@poietica/storage/sqlite'
import { fakeClock, tempDir } from '@poietica/testing/core'
import type { WorkspaceRemoved } from '../../../services/workspaces'
import { migrations } from '../migrations'
import { createWorkspacesRepository } from '../repository'
import { createWorkspacesService, type WorkspacesWorktreePort } from '../service'

async function make(worktree?: WorkspacesWorktreePort) {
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
    ...(worktree === undefined ? {} : { worktree, worktreesDir: path.join(root.path, 'worktrees') }),
  })
  return { service, clock, root, changed, removed, db }
}

describe('workspaces 服务（07 页 §3G）', () => {
  test('同一目录以不同大小写 add 两次 → 返回同一 id，last_opened_at 被更新', async () => {
    const { service, clock, root, db } = await make()
    const dir = path.join(root.path, 'Proj')
    await fs.promises.mkdir(dir, { recursive: true })
    const a = service.add(dir)
    clock.advance(1000)
    const b = service.add(dir.toUpperCase())
    expect(b.id).toBe(a.id)
    expect(b.lastOpenedAt).toBeGreaterThan(a.lastOpenedAt)
    expect(service.list().length).toBe(1)
    db.close()
    await root.dispose()
  })

  test('add 一个文件路径 → workspaces.not_a_directory', async () => {
    const { service, root, db } = await make()
    const file = path.join(root.path, 'a.txt')
    fs.writeFileSync(file, 'x')
    const err = (() => {
      try {
        service.add(file)
        return null
      } catch (e) {
        return e
      }
    })()
    expect(err).toBeInstanceOf(AppError)
    expect((err as AppError).code).toBe('workspaces.not_a_directory')
    db.close()
    await root.dispose()
  })

  test('移除工作区 → 目录与其中文件都还在（工作区只有一种，移除一律不动磁盘）', async () => {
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
    const err = (() => {
      try {
        service.requireUsable(ws.id)
        return null
      } catch (e) {
        return e
      }
    })()
    expect((err as AppError).code).toBe('workspaces.directory_missing')
    db.close()
    await root.dispose()
  })

  test('隔离工作区：创建 worktree、交付补丁、丢弃时回收', async () => {
    const created: unknown[] = []
    const removed: unknown[] = []
    const worktree: WorkspacesWorktreePort = {
      create: async (input) => {
        created.push(input)
        return { path: input.path, branch: input.branch, base: input.base ?? 'HEAD' }
      },
      remove: async (input) => {
        removed.push(input)
      },
      list: async () => [],
      diff: async () => 'diff --git a/a b/a\n',
      apply: async () => ({ applied: true }),
    }
    const { service, root, db } = await make(worktree)
    const source = path.join(root.path, 'repo')
    await fs.promises.mkdir(source, { recursive: true })
    const local = service.add(source)

    const isolated = await service.createIsolated({ sourceWorkspaceId: local.id })
    expect(isolated).toMatchObject({
      mode: 'isolated',
      sourcePath: local.path,
      baseRef: 'HEAD',
      name: 'repo（隔离）',
    })
    expect(created[0]).toMatchObject({ repoPath: local.path, branch: isolated.branch })

    expect(await service.deliver(isolated.id)).toEqual({ applied: true })
    await service.discard(isolated.id)
    expect(removed[0]).toMatchObject({ repoPath: local.path, path: isolated.path })
    expect(service.get(isolated.id)).toBeNull()

    db.close()
    await root.dispose()
  })

  test('启动对账：worktreesDir 里没有记录的孤儿被回收；缺失的隔离目录只报数', async () => {
    const removed: unknown[] = []
    let entries: { path: string }[] = []
    const worktree: WorkspacesWorktreePort = {
      create: async (input) => ({ path: input.path, branch: input.branch, base: 'HEAD' }),
      remove: async (input) => {
        removed.push(input)
      },
      list: async () => entries,
      diff: async () => '',
      apply: async () => ({ applied: true }),
    }
    const { service, root, db } = await make(worktree)
    const source = path.join(root.path, 'repo')
    await fs.promises.mkdir(source, { recursive: true })
    service.add(source)
    const orphan = path.join(root.path, 'worktrees', 'orphan')
    entries = [{ path: orphan }]

    expect(await service.reconcileWorktrees()).toEqual({ orphans: 1, missing: 0 })
    expect(removed[0]).toMatchObject({ path: orphan })

    db.close()
    await root.dispose()
  })
})
