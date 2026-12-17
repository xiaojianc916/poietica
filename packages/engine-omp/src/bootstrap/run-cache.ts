import type { Dirent } from 'node:fs'
import { lstat, readdir, readFile, readlink, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { isPidAlive } from '@oh-my-pi/pi-utils'
import type { Logger } from '@poietica/foundation'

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

const BROWSER_PROFILES_DIR = 'browser-profiles'

const BROWSER_PROFILE = /^omp\.browser\.[a-z]+\.profile$/

export interface RunCacheReclaim {
  readonly dirs: number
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
  if (text === READ_FAILED) return false
  const pid = Number.parseInt(text.trim(), 10)
  return Number.isInteger(pid) && pid > 0 && isPidAlive(pid)
}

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
