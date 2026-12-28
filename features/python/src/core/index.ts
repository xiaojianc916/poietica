import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { defineCoreModule } from '@poietica/core-kernel'
import { AppError } from '@poietica/foundation'
import { isInside } from '@poietica/fs-kit'
import { pathKey } from '@poietica/platform-kit'
import type { PythonStatus } from '../contract'
import { pythonContract, pythonErrors } from '../contract'
import { type CommandBytes, compareVersions, type DetectionDeps, detectPython, type PythonCandidate } from './detect'
import { createInstaller, type InstallerDeps } from './installer'
import { PYTHON_VERSION } from './release'
import { chooseCandidate, isSupported, statusOf } from './status'

const REFRESH_INTERVAL_MS = 5_000

export interface PythonModuleOverrides {
  readonly detection?: {
    readonly run?: DetectionDeps['run']
    readonly exists?: DetectionDeps['exists']
    readonly readdir?: DetectionDeps['readdir']
    readonly which?: DetectionDeps['which']
    readonly env?: DetectionDeps['env']
  }
  readonly installer?: {
    readonly fetch?: InstallerDeps['fetch']
    readonly run?: InstallerDeps['run']
    readonly fs?: InstallerDeps['fs']
    readonly ulid?: InstallerDeps['ulid']
    readonly expectedSha256?: string
  }
}

export function createPythonModule(overrides: PythonModuleOverrides = {}) {
  return defineCoreModule({
    id: 'python',
    contract: pythonContract,
    setup(ctx) {
      const toolsDir = ctx.layout.toolsDir
      const pythonDir = ctx.layout.pythonDir

      let status = statusOf('absent')
      let generation = 0
      let detecting: Promise<PythonStatus> | null = null
      let lastRefreshAt = 0
      let closed = false

      const setStatus = (next: PythonStatus): void => {
        status = next
        if (!closed) ctx.rpc.emit('python.statusChanged', status)
      }

      const installer = createInstaller(
        {
          fetch:
            overrides.installer?.fetch ??
            (async (url, init) => {
              const response = (await fetch(url, init)) as unknown as {
                ok: boolean
                status: number
                headers: { get(name: string): string | null }
                body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }> } } | null
              }
              return response
            }),
          run: overrides.installer?.run ?? runText,
          fs: overrides.installer?.fs ?? {
            mkdir: async (target, opts) => {
              await mkdir(target, { recursive: opts?.recursive ?? false })
            },
            remove: (target, opts) => rm(target, { recursive: opts?.recursive ?? false, force: true }),
            writeFile: async (target, data) => {
              await Bun.write(target, data)
            },
          },
          ulid: overrides.installer?.ulid ?? (() => Bun.randomUUIDv7()),
          log: (level, message, data) => ctx.logger[level](message, data),
          report: (next) => {
            if (next.kind === 'downloading') setStatus(statusOf('downloading', { progress: next.progress }))
            else setStatus(statusOf('installing'))
          },
          now: () => ctx.clock.now(),
          ...(overrides.installer?.expectedSha256 === undefined
            ? {}
            : { expectedSha256: overrides.installer.expectedSha256 }),
        },
        toolsDir,
      )

      const detectionDeps: DetectionDeps = {
        run: overrides.detection?.run ?? ((cmd, args, timeoutMs) => runBytes(cmd, args, timeoutMs, tmpdir())),
        exists: overrides.detection?.exists ?? fileExists,
        readdir: overrides.detection?.readdir ?? readdirNames,
        which: overrides.detection?.which ?? (async (name) => Bun.which(name)),
        env: overrides.detection?.env ?? process.env,
        legacyDir: pythonDir,
        current: null,
        log: (level, message, data) => ctx.logger[level](message, data),
      }

      const readInterpreter = async (): Promise<string | null> => {
        try {
          const value: unknown = await ctx.agentRuntime.settings.getPythonInterpreter()
          return typeof value === 'string' && value.length > 0 ? value : null
        } catch (e) {
          ctx.logger.warn('读取 python.interpreter 失败', { error: String(e) })
          return null
        }
      }

      const applyInterpreter = async (current: string | null, chosenPath: string): Promise<void> => {
        if (current !== null && pathKey(current) === pathKey(chosenPath)) return
        try {
          await ctx.agentRuntime.settings.setPythonInterpreter(chosenPath)
        } catch (e) {
          ctx.logger.warn('写入 python.interpreter 失败', { path: chosenPath, error: String(e) })
        }
      }

      const statusFor = (chosen: PythonCandidate): PythonStatus =>
        isSupported(chosen.version)
          ? statusOf('ready', { version: chosen.version, interpreter: chosen.path })
          : statusOf('outdated', { version: chosen.version, interpreter: chosen.path })

      const detectAndApply = async (preferDetected: boolean, gen: number): Promise<PythonStatus> => {
        const current = await readInterpreter()
        if (closed || gen !== generation) return status
        const candidates = await detectPython({ ...detectionDeps, current })
        if (closed || gen !== generation) return status

        const chosen = chooseCandidate({ candidates, current, preferDetected })
        if (chosen === null) return statusOf('absent')

        await applyInterpreter(current, chosen.path)
        return statusFor(chosen)
      }

      const refresh = async (options: { readonly force?: boolean } = {}): Promise<PythonStatus> => {
        if (isBusy(status)) return status
        if (options.force !== true && ctx.clock.now() - lastRefreshAt < REFRESH_INTERVAL_MS) return status
        if (detecting !== null) return detecting

        const gen = ++generation
        const task = (async (): Promise<PythonStatus> => {
          try {
            const next = await detectAndApply(false, gen)
            if (!closed && gen === generation && !isBusy(status)) setStatus(next)
          } catch (e) {
            if (!closed) ctx.logger.warn('探测本机 Python 失败', { error: String(e) })
          }
          return status
        })()
        detecting = task
        try {
          return await task
        } finally {
          if (detecting === task) detecting = null
          lastRefreshAt = ctx.clock.now()
        }
      }

      const failWith = (code: string, message: string): PythonStatus => {
        setStatus(statusOf('failed', { error: { code, message } }))
        return status
      }

      const failureOf = (e: unknown): { code: string; message: string } =>
        e instanceof AppError
          ? { code: e.code, message: e.message }
          : { code: pythonErrors.install_failed, message: String(e) }

      const runInstall = async (): Promise<PythonStatus> => {
        try {
          await installer.install()
          const next = await detectAndApply(true, generation)
          if (next.state !== 'ready' || next.version === null || compareVersions(next.version, PYTHON_VERSION) < 0) {
            return failWith(pythonErrors.verify_failed, 'Python 安装后没有找到可用版本')
          }
          setStatus(next)
          return status
        } catch (e) {
          const failure = failureOf(e)
          ctx.logger.warn('Python 安装失败', { code: failure.code, error: failure.message })
          return failWith(failure.code, failure.message)
        }
      }

      const installNow = async (): Promise<PythonStatus> => {
        if (isBusy(status)) return status
        if (detecting !== null) await detecting
        if (status.state === 'ready') return status

        generation += 1
        return runInstall()
      }

      const clearLegacyInterpreter = async (): Promise<void> => {
        const current = await readInterpreter()
        if (current === null || !isInside(pythonDir, current)) return
        try {
          await ctx.agentRuntime.settings.setPythonInterpreter(null)
        } catch (e) {
          ctx.logger.warn('清空旧版内置 Python 设置失败', { error: String(e) })
        }
      }

      const removeLegacyInstall = async (): Promise<void> => {
        const hasLegacyDir = await fileExists(pythonDir)
        const hasToolsDir = await fileExists(toolsDir)
        if (!hasLegacyDir && !hasToolsDir) return
        if (hasLegacyDir) await clearLegacyInterpreter()
        await removeLegacyInstallFiles({
          pythonDir,
          toolsDir,
          log: (level, message, data) => ctx.logger[level](message, data),
        })
      }

      ctx.lifecycle.onReady(async () => {
        await removeLegacyInstall()
        ctx.rpc.emit('python.statusChanged', status)
        void refresh({ force: true }).catch((e: unknown) => {
          ctx.logger.warn('探测本机 Python 失败', { error: String(e) })
        })
      })

      ctx.rpc.handle('python.status', () => refresh())
      ctx.rpc.handle('python.install', () => installNow())

      ctx.lifecycle.onShutdown(() => {
        closed = true
        installer.abort()
        abortPythonChildren()
      })
    },
  })
}

const LEGACY_TOOL_PREFIXES = ['python.staging-', 'python.old-', 'python-setup-'] as const

export async function removeLegacyInstallFiles(args: {
  readonly pythonDir: string
  readonly toolsDir: string
  readonly log: (level: 'info' | 'warn', message: string, data?: Record<string, unknown>) => void
}): Promise<void> {
  if (await fileExists(args.pythonDir)) {
    try {
      await rm(args.pythonDir, { recursive: true, force: true })
      args.log('info', '已清理旧版内置 Python 目录', { path: args.pythonDir })
    } catch (e) {
      args.log('warn', '清理旧版内置 Python 目录失败', { path: args.pythonDir, error: String(e) })
    }
  }

  let entries: readonly string[]
  try {
    entries = await readdir(args.toolsDir)
  } catch {
    return
  }
  for (const entry of entries) {
    if (!LEGACY_TOOL_PREFIXES.some((prefix) => entry.startsWith(prefix))) continue
    const target = path.join(args.toolsDir, entry)
    try {
      await rm(target, { recursive: true, force: true })
      args.log('info', '已清理 Python 安装残留', { target })
    } catch (e) {
      args.log('warn', `清理 ${entry} 失败`, { error: String(e) })
    }
  }
}

const activeChildren = new Set<{ kill(): void }>()

function abortPythonChildren(): void {
  for (const child of activeChildren) {
    try {
      child.kill()
    } catch {}
  }
  activeChildren.clear()
}

async function runBytes(cmd: string, args: readonly string[], timeoutMs: number, cwd?: string): Promise<CommandBytes> {
  let proc: { kill(): void } | undefined
  try {
    const spawned = Bun.spawn([cmd, ...args], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: timeoutMs,
      env: process.env,
      ...(cwd === undefined ? {} : { cwd }),
    })
    proc = spawned
    activeChildren.add(spawned)
    const [stdout, stderr] = await Promise.all([
      Bun.readableStreamToArrayBuffer(spawned.stdout),
      Bun.readableStreamToArrayBuffer(spawned.stderr),
    ])
    const code = await spawned.exited
    return { stdout: new Uint8Array(stdout), stderr: new Uint8Array(stderr), code }
  } catch (e) {
    return { stdout: new Uint8Array(), stderr: new TextEncoder().encode(String(e)), code: -1 }
  } finally {
    if (proc !== undefined) activeChildren.delete(proc)
  }
}

async function runText(
  cmd: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string; code: number }> {
  const result = await runBytes(cmd, args, timeoutMs)
  return {
    stdout: new TextDecoder().decode(result.stdout),
    stderr: new TextDecoder().decode(result.stderr),
    code: result.code,
  }
}

async function fileExists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

async function readdirNames(dir: string): Promise<readonly string[]> {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

function isBusy(current: PythonStatus): boolean {
  return current.state === 'downloading' || current.state === 'installing'
}

export default createPythonModule()
