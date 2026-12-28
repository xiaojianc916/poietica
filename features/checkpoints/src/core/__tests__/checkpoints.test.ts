import { afterEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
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

  test('二进制文件在 numstat 里标 binary，行数记 0', async () => {
    const root = await workspace()
    const service = createCheckpointService({ dir: path.join(root, '.shadow') })
    const start = (await service.create({ workspaceRoot: root, reason: 'turn_start' }))!
    await writeFile(path.join(root, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))
    const end = (await service.create({ workspaceRoot: root, reason: 'turn_end' }))!

    expect(await service.diffNumstat({ workspaceRoot: root, from: start.id, to: end.id })).toEqual([
      { path: 'shot.png', added: 0, removed: 0, binary: true },
    ])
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

  test('按线程与轮次取回成对的起止检查点', async () => {
    const root = await workspace()
    let clock = 1_000
    const service = createCheckpointService({ dir: path.join(root, '.shadow'), now: () => ++clock })
    const start = (await service.create({ workspaceRoot: root, reason: 'turn_start', threadId: 't1' }))!
    await writeFile(path.join(root, 'a.txt'), 'x')
    const end = (await service.create({
      workspaceRoot: root,
      reason: 'turn_end',
      threadId: 't1',
      turn: 1,
      startId: start.id,
    }))!
    await service.create({ workspaceRoot: root, reason: 'turn_end', threadId: 't2', turn: 1 })

    expect(await service.turnSpans({ workspaceRoot: root, threadId: 't1' })).toEqual([{ turn: 1, start, end }])
    expect(await service.turnSpans({ workspaceRoot: root, threadId: 't2' })).toEqual([])
  })

  test('工作树是 git 仓库时借用对象库，workspace 自己的 .git 不进快照', async () => {
    const root = await workspace()
    const repo = path.join(root, 'repo')
    await mkdir(repo, { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'test'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: repo })
    await writeFile(path.join(repo, 'tracked.txt'), 'first\n')
    execFileSync('git', ['add', '-A'], { cwd: repo })
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo })

    const dir = path.join(root, 'checkpoints')
    const service = createCheckpointService({ dir })
    const snap = (await service.create({ workspaceRoot: repo, reason: 'manual' }))!
    expect(await service.readFile({ workspaceRoot: repo, checkpoint: snap.id, path: 'tracked.txt' })).toBe('first\n')
    expect(await service.readFile({ workspaceRoot: repo, checkpoint: snap.id, path: '.git/HEAD' })).toBeNull()

    const entries = await readdir(dir)
    const alternates = await readFile(path.join(dir, entries[0]!, 'objects', 'info', 'alternates'), 'utf8')
    expect(alternates.replaceAll('\\', '/')).toContain('/.git/objects')
  })

  test('超过上限的未跟踪文件使快照跳过并返回 null', async () => {
    const root = await workspace()
    const service = createCheckpointService({
      dir: path.join(root, '.shadow'),
      maxUntracked: 2,
    })
    for (const name of ['a.txt', 'b.txt', 'c.txt']) await writeFile(path.join(root, name), 'x')
    expect(await service.create({ workspaceRoot: root, reason: 'manual' })).toBeNull()
  })

  test('大文件未跟踪文件不进入快照，也不被恢复删除', async () => {
    const root = await workspace()
    const service = createCheckpointService({
      dir: path.join(root, '.shadow'),
      bigFileBytes: 4,
    })
    const big = path.join(root, 'big.bin')
    const small = path.join(root, 'a.txt')
    await writeFile(big, '12345678')
    await writeFile(small, 'one')
    const first = (await service.create({ workspaceRoot: root, reason: 'turn_start' }))!
    await writeFile(big, 'abcdefgh')
    await writeFile(small, 'two')
    const second = (await service.create({ workspaceRoot: root, reason: 'turn_end' }))!
    expect(await service.diffPaths({ workspaceRoot: root, from: first.id, to: second.id })).toEqual(['a.txt'])
    await service.restore({ workspaceRoot: root, checkpoint: first.id, expect: second.id, paths: ['a.txt'] })
    expect(await readFile(small, 'utf8')).toBe('one')
    expect(await readFile(big, 'utf8')).toBe('abcdefgh')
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

  test('保留策略按时间与条数裁剪日志，仍能读取有效记录', async () => {
    const root = await workspace()
    let clock = 0
    const service = createCheckpointService({
      dir: path.join(root, '.shadow'),
      now: () => (clock += 1000),
      keep: 2,
      keepMs: 10_000,
    })
    await writeFile(path.join(root, 'a.txt'), 'a')
    for (let index = 0; index < 12; index += 1) {
      await service.create({ workspaceRoot: root, reason: 'manual' })
    }
    const listed = await service.list({ workspaceRoot: root })
    expect(listed.length).toBeLessThanOrEqual(6)
    expect(listed.length).toBeGreaterThan(0)
    expect(listed[0]?.createdAt).toBe(new Date(12_000).toISOString())
    for (const entry of listed) expect(Date.parse(entry.createdAt)).toBeGreaterThanOrEqual(12_000 - 10_000)
  })
})
