import path from 'node:path'
import { killTree, listProcesses } from '@poietica/process'

export interface CoreInstanceDeps {
  readonly isCoreProcess?: (pid: number) => Promise<boolean>
  readonly terminate?: (pid: number) => Promise<void>
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function isCoreProcessOf(pid: number): Promise<boolean> {
  if (!isAlive(pid)) return false
  const processes = await listProcesses()
  return processes.some((entry) => entry.pid === pid && entry.name.toLowerCase().startsWith('poietica'))
}

async function terminateCore(pid: number): Promise<void> {
  await killTree(pid)
}

/**
 * 同一数据根只留一个 Core：开发期页面热重载或上次进程异常退出会留下旧的 Core 进程树，
 * 它仍在写会话文件与 SQLite；新 Core 启动前先让旧的那棵进程树退出，再把自己的 pid 写进去。
 */
export async function claimCoreInstance(
  coreDir: string,
  deps: CoreInstanceDeps = {},
): Promise<{ readonly retiredPid: number | null }> {
  const pidFile = path.join(coreDir, 'core.pid')
  let previous: number | null = null
  try {
    const parsed = Number((await Bun.file(pidFile).text()).trim())
    if (Number.isInteger(parsed) && parsed > 0 && parsed !== process.pid) previous = parsed
  } catch {
    previous = null
  }
  let retiredPid: number | null = null
  if (previous !== null) {
    const isCore = deps.isCoreProcess ?? isCoreProcessOf
    const terminate = deps.terminate ?? terminateCore
    if (await isCore(previous)) {
      await terminate(previous)
      retiredPid = previous
    }
  }
  await Bun.write(pidFile, String(process.pid))
  return { retiredPid }
}
