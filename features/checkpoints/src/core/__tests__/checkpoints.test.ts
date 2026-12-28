import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createCheckpointService } from '../checkpoints'

const roots: string[] = []

async function workspace(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'poietica-checkpoints-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('影子检查点', () => {
  test('快照记录工作树状态，可读文件、比对与按路径恢复', async () => {
    const root = await workspace()
    const service = createCheckpointService({ dir: path.join(root, '.shadow') })
    const file = path.join(root, 'a.txt')
    await writeFile(file, 'one')

    const first = (await service.create({ workspaceRoot: root, reason: 'turn_start', threadId: 't1' }))!
    expect(first).not.toBeNull()
    await writeFile(file, 'two')
    const second = (await service.create({ workspaceRoot: root, reason: 'turn_end', threadId: 't1', turn: 1 }))!

    expect(await service.readFile({ workspaceRoot: root, checkpoint: first.id, path: 'a.txt' })).toBe('one')
    expect(await service.readFile({ workspaceRoot: root, checkpoint: second.id, path: 'a.txt' })).toBe('two')
    expect(await service.diffPaths({ workspaceRoot: root, from: first.id, to: second.id })).toEqual(['a.txt'])

    const restored = await service.restore({
      workspaceRoot: root,
      checkpoint: first.id,
      expect: second.id,
      paths: ['a.txt'],
    })
    expect(restored.restored).toEqual(['a.txt'])
    expect(await readFile(file, 'utf8')).toBe('one')

    const listed = await service.list({ workspaceRoot: root })
    expect(listed.map((entry) => entry.reason)).toEqual(['revert', 'turn_end', 'turn_start'])
  })

  test('diffPaths / diffNumstat / changedPaths 与恢复时删除这一轮新建的文件', async () => {
    const root = await workspace()
    const service = createCheckpointService({ dir: path.join(root, '.shadow') })
    const a = path.join(root, 'a.txt')
    const b = path.join(root, 'b.txt')
    await writeFile(a, 'one')
    const start = (await service.create({ workspaceRoot: root, reason: 'turn_start' }))!
    await writeFile(a, 'two')
    await writeFile(b, 'new')
    const end = (await service.create({ workspaceRoot: root, reason: 'turn_end' }))!

    expect(await service.diffPaths({ workspaceRoot: root, from: start.id, to: end.id })).toEqual(['a.txt', 'b.txt'])
    expect(await service.diffNumstat({ workspaceRoot: root, from: start.id, to: end.id })).toEqual([
      { path: 'a.txt', added: 1, removed: 1, binary: false },
      { path: 'b.txt', added: 1, removed: 0, binary: false },
    ])
    expect(await service.readFile({ workspaceRoot: root, checkpoint: start.id, path: 'b.txt' })).toBeNull()
    expect(await service.changedPaths({ workspaceRoot: root, checkpoint: start.id })).toEqual(['a.txt', 'b.txt'])

    await service.restore({ workspaceRoot: root, checkpoint: start.id, expect: end.id, paths: ['a.txt', 'b.txt'] })
    expect(await readFile(a, 'utf8')).toBe('one')
    await expect(readFile(b, 'utf8')).rejects.toThrow()
  })

  test('检查点之后手动改过目标文件时整次拒绝恢复', async () => {
    const root = await workspace()
    const service = createCheckpointService({ dir: path.join(root, '.shadow') })
    const file = path.join(root, 'a.txt')
    await writeFile(file, 'one')
    const first = (await service.create({ workspaceRoot: root, reason: 'turn_start' }))!
    await writeFile(file, 'two')
    const second = (await service.create({ workspaceRoot: root, reason: 'turn_end' }))!
    await writeFile(file, 'manual')
    expect(await service.changedPaths({ workspaceRoot: root, checkpoint: second.id })).toEqual(['a.txt'])

    await expect(
      service.restore({ workspaceRoot: root, checkpoint: first.id, expect: second.id, paths: ['a.txt'] }),
    ).rejects.toMatchObject({ code: 'checkpoints.conflict' })
    expect(await readFile(file, 'utf8')).toBe('manual')
  })

  test('恢复前先存下当前状态为 revert 检查点，可再恢复回去', async () => {
    const root = await workspace()
    const service = createCheckpointService({ dir: path.join(root, '.shadow') })
    const file = path.join(root, 'a.txt')
    await writeFile(file, 'one')
    const first = (await service.create({ workspaceRoot: root, reason: 'turn_start' }))!
    await writeFile(file, 'two')
    const second = (await service.create({ workspaceRoot: root, reason: 'turn_end' }))!

    await service.restore({ workspaceRoot: root, checkpoint: first.id, expect: second.id, paths: ['a.txt'] })
    expect(await readFile(file, 'utf8')).toBe('one')
    const revert = (await service.list({ workspaceRoot: root, reason: 'revert' }))[0]!
    const current = (await service.create({ workspaceRoot: root, reason: 'manual' }))!

    await service.restore({
      workspaceRoot: root,
      checkpoint: revert.id,
      expect: current.id,
      paths: ['a.txt'],
    })
    expect(await readFile(file, 'utf8')).toBe('two')
  })

  test('拒绝工作区之外的路径', async () => {
    const root = await workspace()
    const service = createCheckpointService({ dir: path.join(root, '.shadow') })
    await writeFile(path.join(root, 'a.txt'), 'one')
    const first = (await service.create({ workspaceRoot: root, reason: 'turn_start' }))!
    const second = (await service.create({ workspaceRoot: root, reason: 'manual' }))!
    await expect(
      service.restore({ workspaceRoot: root, checkpoint: first.id, expect: second.id, paths: ['../outside.txt'] }),
    ).rejects.toMatchObject({ code: 'checkpoints.invalid_path' })
  })

  test('被杀掉的 git 留下的 index.lock：新锁保留并失败，过期锁清掉后恢复', async () => {
    const root = await workspace()
    const dir = path.join(root, '.shadow')
    const service = createCheckpointService({ dir, staleLockMs: 60_000 })
    await writeFile(path.join(root, 'a.txt'), 'a')
    const first = (await service.create({ workspaceRoot: root, reason: 'manual' }))!
    const entries = await readdir(dir)
    const lock = path.join(dir, entries[0]!, 'index.lock')
    await writeFile(path.join(root, 'a.txt'), 'b')
    await writeFile(lock, '')

    await expect(service.create({ workspaceRoot: root, reason: 'manual' })).rejects.toMatchObject({
      code: 'checkpoints.git_failed',
    })
    expect((await stat(lock).catch(() => null)) !== null).toBe(true)

    const old = new Date(Date.now() - 60_000)
    await utimes(lock, old, old)
    const second = (await service.create({ workspaceRoot: root, reason: 'manual' }))!
    expect(second.tree).not.toBe(first.tree)
    expect(await stat(lock).catch(() => null)).toBeNull()
  })
})
