import type { Dirent } from 'node:fs'
import { lstat, readdir, readFile, readlink, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { isPidAlive } from '@oh-my-pi/pi-utils'
import type { Logger } from '@poietica/foundation'

/**
 * 回收 omp 浏览器留下的运行缓存。
 *
 * omp 有两处 Chrome 的 user-data-dir：
 * - `<omp>/run/daemons/<scope>/omp.browser.<模式>.profile`（headless / headed daemon，按项目长期复用）；
 * - `<omp>/browser-profiles/<浏览器名>-<hash>`（omp 拉起本机 Chrome 时传的 `--user-data-dir`）。
 *
 * Chrome 对这两份 profile 的缓存没有上限，实测一个开发库积到 130 MB、一个正式库的 browser-profiles
 * 积到 162 MB：WasmTtsEngine 25 MB、component_crx_cache 35 MB、optimization_guide_model_store 41 MB、
 * 证书吊销表 13 MB、着色器缓存与指标文件十几 MB。我们不经过 Electron 的 session，这些目录没有别的回收
 * 通道 —— omp 自己的 `gc` 只管会话媒体（blobs）。
 *
 * 只清**缓存层**：Cookies、Login Data、Local Storage、Preferences 一个不动 —— 缓存 Chrome 自己会重建，
 * 登录态清掉用户就得重新登录。调用时机是 Core 启动时（引擎创建之前，本进程还没有任何会话），并且避开
 * 还活着的进程（daemon 看 `broker.pid`、Chrome 看 `SingletonLock`：整份跳过，另一个进程可能正用着同一份 profile）。
 */

/**
 * Chrome / Chromium 的缓存层：profile 根下与 `Default/` 下各有一份。
 *
 * 前半是缓存（HTTP / V8 / 着色器 / 指标），后半是 Chrome 自己下载的组件与模型（组件 CRX、连字与拼写
 * 数据、优化指南模型、变体种子……）：两者 Chrome 都会按需重建，删掉只是下一次用得慢一点。
 * 登录态与站点数据（Cookies、Login Data、Local Storage、IndexedDB、Preferences）一个都不在这个表里。
 */
const CACHE_DIRS = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'GPUPersistentCache',
  'GrShaderCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'ShaderCache',
  'component_crx_cache',
  'extensions_crx_cache',
  'CertificateRevocation',
  'BrowserMetrics',
  'BrowserMetrics-spare.pma',
  'WasmTtsEngine',
  'ActorSafetyLists',
  'hyphen-data',
  'ZxcvbnData',
  'segmentation_platform',
  'optimization_guide_model_store',
  'OptimizationGuideModelsManifest',
  'OptimizationHints',
  'TrustTokenKeyCommitments',
  'PKIMetadata',
  'SafetyTips',
  'SSLErrorAssistant',
  'MEIPreload',
  'Subresource Filter',
  'Variations',
  'VariationsSafeSeedV2',
  'VariationsSeedV2',
] as const

/** `<omp>/browser-profiles/<名字>`：omp 拉起本机 Chrome 时给的 user-data-dir（与 daemon 的 profile 分开） */
const BROWSER_PROFILES_DIR = 'browser-profiles'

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

/**
 * Chrome 自己的 user-data-dir 锁：`SingletonLock`（Windows 是普通文件，POSIX 是指向 `<host>-<pid>` 的符号链接）。
 * 有锁且 pid 还活着就整份跳过；锁在但读不出 pid（权限、别的形态）也按「在跑」处理 —— 宁可少清一次。
 */
async function chromeProfileIsLive(profileDir: string): Promise<boolean> {
  const lock = path.join(profileDir, 'SingletonLock')
  try {
    await lstat(lock)
  } catch {
    return false
  }
  let text = ''
  try {
    text = await readFile(lock, 'utf8')
  } catch {
    try {
      text = await readlink(lock)
    } catch {
      return true
    }
  }
  const pid = Number.parseInt(text.slice(text.lastIndexOf('-') + 1), 10)
  if (!Number.isInteger(pid) || pid <= 0) return true
  return isPidAlive(pid)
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
 * 清一遍 `<ompRoot>/run/daemons/*` 与 `<ompRoot>/browser-profiles/*` 下浏览器 profile 的缓存层。
 * 返回删掉的份数与字节数（只用于日志）。单个目录删不掉（Windows 上被占用是 EPERM / EBUSY）只记 warn，不挡启动。
 */
export async function reclaimBrowserRunCaches(ompRoot: string, logger: Logger): Promise<RunCacheReclaim> {
  let dirs = 0
  let bytes = 0
  const daemonsDir = path.join(ompRoot, 'run', 'daemons')
  for (const scope of await entriesOf(daemonsDir)) {
    if (!scope.isDirectory()) continue
    const scopeDir = path.join(daemonsDir, scope.name)
    if (await scopeIsLive(scopeDir)) continue
    const part = await reclaimScope(scopeDir, logger)
    dirs += part.dirs
    bytes += part.bytes
  }
  /* omp 拉起本机 Chrome 时的 user-data-dir：一份 profile 用到上百 MB 全是组件与着色器缓存，
     登录态在 Default/ 里，不动。 */
  const profilesDir = path.join(ompRoot, BROWSER_PROFILES_DIR)
  for (const profile of await entriesOf(profilesDir)) {
    if (!profile.isDirectory()) continue
    const profileDir = path.join(profilesDir, profile.name)
    if (await chromeProfileIsLive(profileDir)) continue
    const part = await reclaimProfile(profileDir, logger)
    dirs += part.dirs
    bytes += part.bytes
  }
  return { dirs, bytes }
}
