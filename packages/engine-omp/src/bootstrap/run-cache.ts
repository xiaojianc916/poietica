import type { Dirent } from 'node:fs'
import { readdir, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { isPidAlive } from '@oh-my-pi/pi-utils'
import type { Logger } from '@poietica/foundation'

/**
 * 回收 omp 浏览器 daemon 留下的运行缓存。
 *
 * omp 把 Chrome 的 user-data-dir 放在 `<omp>/run/daemons/<scope>/omp.browser.<模式>.profile`，并且按项目
 * **长期复用**（登录态、偏好、扩展都靠它）。Chrome 对这份 profile 的缓存没有上限，实测一个开发库积到
 * 130 MB：WasmTtsEngine 25 MB、component_crx_cache 47 MB、证书吊销表 13 MB、着色器缓存与指标文件十几 MB。
 * 我们不经过 Electron 的 session，这些目录没有别的回收通道 —— omp 自己的 `gc` 只管会话媒体（blobs）。
 *
 * 只清**缓存层**：Cookies、Login Data、Local Storage、Preferences 一个不动 —— 缓存 Chrome 自己会重建，
 * 登录态清掉用户就得重新登录。调用时机是 Core 启动时（引擎创建之前，本进程还没有任何会话），并且避开
 * 还活着的 daemon（`broker.pid` 能答话就整 scope 跳过：另一个进程可能正用着同一份 profile）。
 */

/** Chrome / Chromium 的缓存目录：profile 根下与 `Default/` 下各有一份 */
const CACHE_DIRS = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'GrShaderCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'ShaderCache',
  'component_crx_cache',
  'CertificateRevocation',
  'BrowserMetrics',
  'WasmTtsEngine',
] as const

/** 一个项目 scope 的浏览器 profile（headless / headed 各一份） */
const BROWSER_PROFILE = /^omp\.browser\.[a-z]+\.profile$/

export interface RunCacheReclaim {
  /** 删掉的目录份数 */
  readonly dirs: number
  /** 这些目录原来的字节数 */
  readonly bytes: number
}

const READ_FAILED = Symbol('read failed')

async function entriesOf(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

async function sizeOf(target: string): Promise<number> {
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(target)
  } catch {
    return 0
  }
  if (!info.isDirectory()) return info.size
  let total = 0
  for (const entry of await entriesOf(target)) total += await sizeOf(path.join(target, entry.name))
  return total
}

async function scopeIsLive(scopeDir: string): Promise<boolean> {
  let text: string | typeof READ_FAILED
  try {
    text = await readFile(path.join(scopeDir, 'broker.pid'), 'utf8')
  } catch {
    text = READ_FAILED
  }
  /* 没有 pid 文件 = 上一次运行没留下守护进程，可以清 */
  if (text === READ_FAILED) return false
  const pid = Number.parseInt(text.trim(), 10)
  return Number.isInteger(pid) && pid > 0 && isPidAlive(pid)
}

async function removeDir(target: string, logger: Logger): Promise<boolean> {
  try {
    await rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    return true
  } catch (error) {
    logger.warn('browser run cache not reclaimed', { target, error: String(error) })
    return false
  }
}

/** 一个 profile（headless / headed）的缓存层：profile 根与 Default/ 下同名的那几层 */
async function reclaimProfile(profileDir: string, logger: Logger): Promise<RunCacheReclaim> {
  let dirs = 0
  let bytes = 0
  for (const base of [profileDir, path.join(profileDir, 'Default')]) {
    for (const name of CACHE_DIRS) {
      const target = path.join(base, name)
      const size = await sizeOf(target)
      if (size === 0) continue
      if (!(await removeDir(target, logger))) continue
      dirs += 1
      bytes += size
    }
  }
  return { dirs, bytes }
}

/** 一个项目 scope 下的所有浏览器 profile */
async function reclaimScope(scopeDir: string, logger: Logger): Promise<RunCacheReclaim> {
  let dirs = 0
  let bytes = 0
  for (const entry of await entriesOf(scopeDir)) {
    if (!entry.isDirectory() || !BROWSER_PROFILE.test(entry.name)) continue
    const part = await reclaimProfile(path.join(scopeDir, entry.name), logger)
    dirs += part.dirs
    bytes += part.bytes
  }
  return { dirs, bytes }
}

/**
 * 清一遍 `<ompRoot>/run/daemons/*` 下浏览器 profile 的缓存层。返回删掉的份数与字节数（只用于日志）。
 * 单个目录删不掉（Windows 上被占用是 EPERM / EBUSY）只记 warn，不挡启动。
 */
export async function reclaimBrowserRunCaches(ompRoot: string, logger: Logger): Promise<RunCacheReclaim> {
  const daemonsDir = path.join(ompRoot, 'run', 'daemons')
  let dirs = 0
  let bytes = 0
  for (const scope of await entriesOf(daemonsDir)) {
    if (!scope.isDirectory()) continue
    const scopeDir = path.join(daemonsDir, scope.name)
    if (await scopeIsLive(scopeDir)) continue
    const part = await reclaimScope(scopeDir, logger)
    dirs += part.dirs
    bytes += part.bytes
  }
  return { dirs, bytes }
}
