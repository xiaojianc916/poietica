import { workerHostEntry } from '@oh-my-pi/pi-utils'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import type { MediaGcResult } from '@poietica/runtime-protocol'
import { MAINTENANCE_MODE } from '../bootstrap/maintenance'

const GC_TIMEOUT_MS = 120_000
const STDERR_TAIL = 2_000

export function coreSelfCommand(
  entry: string | null = workerHostEntry(),
  compiled: boolean = process.env.PI_COMPILED === 'true',
): string[] {
  if (compiled) return [process.execPath]
  if (entry === null) throw new AppError(SystemErrorCode.internal, '不在 Core 的入口里运行，拉不起维护子进程')
  return [process.execPath, entry]
}

export function parseGcOutput(stdout: string): MediaGcResult {
  const start = stdout.indexOf('{')
  let parsed: unknown
  try {
    parsed = start < 0 ? undefined : JSON.parse(stdout.slice(start))
  } catch {
    parsed = undefined
  }
  const blobs = (parsed as { blobs?: { deleted?: unknown; bytes?: unknown; errors?: unknown } } | undefined)?.blobs
  if (typeof blobs?.deleted !== 'number' || typeof blobs.bytes !== 'number') {
    throw new AppError(SystemErrorCode.internal, `看不懂 omp gc 的输出：${stdout.slice(0, STDERR_TAIL)}`)
  }
  return {
    deletedFiles: blobs.deleted,
    freedBytes: blobs.bytes,
    errors: Array.isArray(blobs.errors) ? blobs.errors.map(String) : [],
  }
}

export interface OmpMediaGcOptions {
  readonly command?: () => readonly string[]
  readonly timeoutMs?: number
}

export function ompMediaGc(
  agentDir: string,
  o: OmpMediaGcOptions = {},
): (signal?: AbortSignal) => Promise<MediaGcResult> {
  return async (signal) => {
    const proc = Bun.spawn([...(o.command ?? coreSelfCommand)(), MAINTENANCE_MODE, '--agent-dir', agentDir], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      windowsHide: true,
      timeout: o.timeoutMs ?? GC_TIMEOUT_MS,
      ...(signal === undefined ? {} : { signal }),
    })
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (code !== 0) {
      const why = proc.signalCode === null ? `退出码 ${code}` : `被 ${proc.signalCode} 结束`
      throw new AppError(SystemErrorCode.internal, `会话媒体回收没有跑完（${why}）：${stderr.slice(-STDERR_TAIL)}`)
    }
    return parseGcOutput(stdout)
  }
}
