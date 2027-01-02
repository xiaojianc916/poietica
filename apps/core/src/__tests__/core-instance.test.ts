import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { claimCoreInstance } from '../core-instance'

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'poietica-core-instance-'))
  try {
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe('core 单实例接管', () => {
  test('旧 pid 属于存活的 Core 时终止它并写入自己的 pid', async () => {
    await withDir(async (dir) => {
      await writeFile(path.join(dir, 'core.pid'), '424242')
      const terminated: number[] = []
      const { retiredPid } = await claimCoreInstance(dir, {
        isCoreProcess: async (pid) => pid === 424242,
        terminate: async (pid) => {
          terminated.push(pid)
        },
      })
      expect(retiredPid).toBe(424242)
      expect(terminated).toEqual([424242])
      expect((await readFile(path.join(dir, 'core.pid'), 'utf8')).trim()).toBe(String(process.pid))
    })
  })

  test('旧 pid 不是 Core 进程时不动它，仍写入自己的 pid', async () => {
    await withDir(async (dir) => {
      await writeFile(path.join(dir, 'core.pid'), '424242')
      let called = false
      const { retiredPid } = await claimCoreInstance(dir, {
        isCoreProcess: async () => false,
        terminate: async () => {
          called = true
        },
      })
      expect(retiredPid).toBeNull()
      expect(called).toBe(false)
      expect((await readFile(path.join(dir, 'core.pid'), 'utf8')).trim()).toBe(String(process.pid))
    })
  })

  test('pid 文件缺失或内容非法时直接接管', async () => {
    await withDir(async (dir) => {
      await writeFile(path.join(dir, 'core.pid'), 'not-a-pid')
      let called = false
      const { retiredPid } = await claimCoreInstance(dir, {
        isCoreProcess: async () => {
          called = true
          return true
        },
        terminate: async () => {
          called = true
        },
      })
      expect(retiredPid).toBeNull()
      expect(called).toBe(false)
      expect((await readFile(path.join(dir, 'core.pid'), 'utf8')).trim()).toBe(String(process.pid))
    })
  })
})
