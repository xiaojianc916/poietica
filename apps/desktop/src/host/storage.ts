import { CHROMIUM_CODE_CACHE_BYTES, CHROMIUM_HTTP_CACHE_BYTES } from '@poietica/runtime-layout/storage-budget'
import { mkdir, readdir, readFile, rename, writeFile } from 'fs/promises'
import path from 'path'
import type { Logger } from './log'

/*
 * 存储占用与清理（原 features/platform/src/host/storage-service.ts 的 nsh 宿主版）。
 *
 * nsh 没有 Electron 的 Session.clearCache / clearStorageData：内置浏览器与卡片走
 * WebView2，它的 profile 在 %LOCALAPPDATA%\<app id>\WebView2，缓存与站点数据按目录量、按目录删。
 * 目录扫描、硬链接去重与递归删除交给 poietica-native 的 NativeStorage（无 1 万目录项上限，
 * 硬链接按卷序列号 + 文件索引只记一次）。
 * nsh 运行时不认 node: 前缀，内置模块用裸名（见 biome.json 对本文件的例外）。
 */

export type StorageEntryId =
  | 'conversations'
  | 'database'
  | 'attachments'
  | 'checkpoints'
  | 'omp-other'
  | 'tools'
  | 'logs'
  | 'kernel-cache'
  | 'browser-data'
  | 'kernel-state'

export type StorageClearKind = 'cache' | 'logs' | 'browser'

export interface StorageEntryView {
  readonly id: StorageEntryId
  readonly label: string
  readonly bytes: number
  readonly cleanable: 'none' | 'safe' | 'confirm'
}

export interface StorageUsageView {
  readonly entries: readonly StorageEntryView[]
  readonly measuredAt: number | null
}

export interface StorageScanJob {
  readonly paths: readonly string[]
  readonly skip: readonly string[]
}

export interface StorageBackend {
  measure(jobs: readonly StorageScanJob[], maxFiles: number): Promise<readonly number[]>
  removeTrees(paths: readonly string[]): Promise<void>
  openFolder(path: string): void
}

export interface StorageBudget {
  readonly httpCacheBytes: number
  readonly codeCacheBytes: number
}

export interface HostStorageOptions {
  readonly dataRoot: string
  readonly webviewDir: string | null
  readonly log: Logger
  readonly backend: StorageBackend
  readonly maxFiles?: number
  readonly now?: () => number
  readonly budget?: StorageBudget
}

export const STORAGE_LABELS: Readonly<Record<StorageEntryId, string>> = Object.freeze({
  conversations: '聊天',
  database: 'Agent 数据',
  attachments: '附件',
  checkpoints: '检查点',
  'omp-other': 'Agent 数据',
  tools: '内置工具',
  logs: '日志',
  'kernel-cache': '浏览器缓存',
  'browser-data': '浏览器数据',
  'kernel-state': '浏览器数据',
})

export const STORAGE_CLEANABLE: Readonly<Record<StorageEntryId, 'none' | 'safe' | 'confirm'>> = Object.freeze({
  conversations: 'none',
  database: 'none',
  attachments: 'none',
  checkpoints: 'none',
  'omp-other': 'none',
  tools: 'none',
  logs: 'safe',
  'kernel-cache': 'safe',
  'browser-data': 'confirm',
  'kernel-state': 'none',
})

export const STORAGE_ORDER: readonly StorageEntryId[] = [
  'conversations',
  'database',
  'attachments',
  'checkpoints',
  'omp-other',
  'tools',
  'logs',
  'kernel-cache',
  'browser-data',
  'kernel-state',
]

const DEFAULT_MAX_FILES = 200_000
const HTTP_OVERSHOOT = 1.25
const WEBVIEW_ROOT = 'EBWebView'
const webviewDefault = 'Default'
const WEBVIEW_CACHE_NAMES = ['Cache', 'Code Cache'] as const
const WEBVIEW_BROWSER_DATA_NAMES = [
  'Network',
  'Local Storage',
  'Session Storage',
  'IndexedDB',
  'Service Worker',
  'File System',
  'WebStorage',
  'databases',
  'blob_storage',
  'Cookies',
  'Cookies-journal',
] as const

interface StorageLayout {
  readonly root: string
  readonly coreDir: string
  readonly attachmentsDir: string
  readonly checkpointsDir: string
  readonly ompRoot: string
  readonly ompAgentDir: string
  readonly ompBlobsDir: string
  readonly nativeHomeDir: string
  readonly toolsDir: string
  readonly logsDir: string
  readonly usageFile: string
}

function storageLayout(root: string): StorageLayout {
  const resolved = path.resolve(root)
  const ompRoot = path.join(resolved, 'omp')
  const ompAgentDir = path.join(ompRoot, 'agent')
  return {
    root: resolved,
    coreDir: path.join(resolved, 'core'),
    attachmentsDir: path.join(resolved, 'attachments'),
    checkpointsDir: path.join(resolved, 'checkpoints'),
    ompRoot,
    ompAgentDir,
    ompBlobsDir: path.join(ompAgentDir, 'blobs'),
    nativeHomeDir: path.join(resolved, 'native-home'),
    toolsDir: path.join(resolved, 'tools'),
    logsDir: path.join(resolved, 'logs'),
    usageFile: path.join(resolved, 'storage-usage.json'),
  }
}

function ebWebViewDir(webviewDir: string): string {
  return path.join(webviewDir, WEBVIEW_ROOT)
}

function webviewCachePaths(webviewDir: string): string[] {
  const profile = path.join(ebWebViewDir(webviewDir), webviewDefault)
  return WEBVIEW_CACHE_NAMES.map((name) => path.join(profile, name))
}

function webviewBrowserDataPaths(webviewDir: string): string[] {
  const profile = path.join(ebWebViewDir(webviewDir), webviewDefault)
  return WEBVIEW_BROWSER_DATA_NAMES.map((name) => path.join(profile, name))
}

export class HostStorage {
  readonly #layout: StorageLayout
  readonly #webviewDir: string | null
  readonly #log: Logger
  readonly #backend: StorageBackend
  readonly #maxFiles: number
  readonly #now: () => number
  readonly #budget: StorageBudget
  #usageLoaded: Promise<StorageUsageView | null> | null = null
  #scanning: Promise<StorageUsageView> | null = null

  constructor(options: HostStorageOptions) {
    this.#layout = storageLayout(options.dataRoot)
    this.#webviewDir = options.webviewDir
    this.#log = options.log
    this.#backend = options.backend
    this.#maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
    this.#now = options.now ?? (() => Date.now())
    this.#budget = options.budget ?? {
      httpCacheBytes: CHROMIUM_HTTP_CACHE_BYTES,
      codeCacheBytes: CHROMIUM_CODE_CACHE_BYTES,
    }
  }

  report(options?: { readonly refresh?: boolean }): Promise<StorageUsageView> {
    if (options?.refresh === true) return this.#fresh()
    this.#usageLoaded ??= this.#loadCached()
    return this.#usageLoaded.then((cached) => (cached === null || cached.measuredAt === null ? this.#fresh() : cached))
  }

  async clear(kind: StorageClearKind): Promise<{ freedBytes: number }> {
    if (kind === 'cache') return this.#clearCache()
    if (kind === 'logs') return this.#clearLogs()
    return this.#clearBrowserData()
  }

  async openDataFolder(): Promise<Record<string, never>> {
    this.#backend.openFolder(this.#layout.root)
    return {}
  }

  #fresh(): Promise<StorageUsageView> {
    const scanned = this.#refreshCache()
    this.#usageLoaded = scanned
    return scanned
  }

  #refreshCache(): Promise<StorageUsageView> {
    if (this.#scanning === null) {
      this.#scanning = this.#scanAndCache().finally(() => {
        this.#scanning = null
      })
    }
    return this.#scanning
  }

  #measureRequests(): readonly { readonly paths: readonly string[]; readonly skip: readonly string[] }[] {
    const layout = this.#layout
    const cachePaths = this.#webviewDir === null ? [] : webviewCachePaths(this.#webviewDir)
    const browserPaths = this.#webviewDir === null ? [] : [ebWebViewDir(this.#webviewDir)]
    return [
      { paths: [path.join(layout.ompAgentDir, 'sessions'), layout.ompBlobsDir], skip: [] },
      { paths: [layout.coreDir], skip: [] },
      { paths: [layout.attachmentsDir], skip: [] },
      { paths: [layout.checkpointsDir], skip: [] },
      {
        paths: [layout.ompRoot],
        skip: [path.join(layout.ompAgentDir, 'sessions'), layout.ompBlobsDir],
      },
      { paths: [layout.toolsDir, layout.nativeHomeDir], skip: [] },
      { paths: [layout.logsDir], skip: [] },
      { paths: cachePaths, skip: [] },
      { paths: browserPaths, skip: cachePaths },
      { paths: [], skip: [] },
    ]
  }

  async #measure(request: StorageScanJob): Promise<number> {
    const [bytes] = await this.#backend.measure([request], this.#maxFiles)
    return bytes ?? 0
  }

  async #scanAndCache(): Promise<StorageUsageView> {
    const measured = await this.#backend.measure(this.#measureRequests(), this.#maxFiles)
    const usage: StorageUsageView = {
      entries: STORAGE_ORDER.map((id, index) => ({
        id,
        label: STORAGE_LABELS[id],
        bytes: Math.max(0, Math.floor(measured[index] ?? 0)),
        cleanable: STORAGE_CLEANABLE[id],
      })),
      measuredAt: this.#now(),
    }
    await this.#saveCached(usage)
    return usage
  }

  async #loadCached(): Promise<StorageUsageView | null> {
    let text: string
    try {
      text = await readFile(this.#layout.usageFile, 'utf8')
    } catch {
      return null
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      this.#log.warn('storage usage cache is not JSON', { error: String(error) })
      return null
    }
    const usage = parseUsage(parsed)
    if (usage === null) {
      this.#log.warn('storage usage cache has an invalid shape')
      return null
    }
    return usage
  }

  async #saveCached(usage: StorageUsageView): Promise<void> {
    const temp = `${this.#layout.usageFile}.tmp`
    try {
      await mkdir(this.#layout.root, { recursive: true })
      await writeFile(temp, JSON.stringify(usage, null, 2))
      await rename(temp, this.#layout.usageFile)
    } catch (error) {
      this.#log.warn('storage usage cache save failed', { error: String(error) })
    }
  }

  /**
   * 启动后兜底：WebView2 的 HTTP 缓存超出预算 1.25 倍、或代码缓存超出预算时清掉对应目录。
   * 返回清掉的份（`webview:http` / `webview:code`），供调用方记日志。
   */
  async enforceBudgets(): Promise<readonly string[]> {
    if (this.#webviewDir === null) return []
    const profile = path.join(ebWebViewDir(this.#webviewDir), webviewDefault)
    const trimmed: string[] = []
    const http = path.join(profile, WEBVIEW_CACHE_NAMES[0])
    if ((await this.#measure({ paths: [http], skip: [] })) > this.#budget.httpCacheBytes * HTTP_OVERSHOOT) {
      await this.#backend.removeTrees([http])
      trimmed.push('webview:http')
    }
    const code = path.join(profile, WEBVIEW_CACHE_NAMES[1])
    if ((await this.#measure({ paths: [code], skip: [] })) > this.#budget.codeCacheBytes) {
      await this.#backend.removeTrees([code])
      trimmed.push('webview:code')
    }
    return trimmed
  }

  async #clearCache(): Promise<{ freedBytes: number }> {
    if (this.#webviewDir === null) return { freedBytes: 0 }
    const paths = webviewCachePaths(this.#webviewDir)
    const request = { paths, skip: [] }
    const before = await this.#measure(request)
    await this.#backend.removeTrees(paths)
    const after = await this.#measure(request)
    return { freedBytes: Math.max(0, before - after) }
  }

  async #clearLogs(): Promise<{ freedBytes: number }> {
    const logsDir = this.#layout.logsDir
    const request = { paths: [logsDir], skip: [] }
    const before = await this.#measure(request)
    const today = localLogDate(new Date(this.#now()))
    let names: string[] = []
    try {
      names = await readdir(logsDir)
    } catch {
      names = []
    }
    const doomed = names
      .filter((name) => isDailyLogFile(name) && !name.endsWith(`-${today}.jsonl`))
      .map((name) => path.join(logsDir, name))
    if (doomed.length > 0) await this.#backend.removeTrees(doomed)
    const after = await this.#measure(request)
    return { freedBytes: Math.max(0, before - after) }
  }

  async #clearBrowserData(): Promise<{ freedBytes: number }> {
    if (this.#webviewDir === null) return { freedBytes: 0 }
    const cachePaths = webviewCachePaths(this.#webviewDir)
    const request = { paths: [ebWebViewDir(this.#webviewDir)], skip: cachePaths }
    const before = await this.#measure(request)
    await this.#backend.removeTrees(webviewBrowserDataPaths(this.#webviewDir))
    const after = await this.#measure(request)
    return { freedBytes: Math.max(0, before - after) }
  }
}

function parseUsage(value: unknown): StorageUsageView | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const measuredAt = parseMeasuredAt(record.measuredAt)
  if (measuredAt === undefined) return null
  const rawEntries = record.entries
  if (!Array.isArray(rawEntries)) return null
  const entries: StorageEntryView[] = []
  for (const raw of rawEntries) {
    const entry = parseEntry(raw)
    if (entry === null) return null
    entries.push(entry)
  }
  return { entries, measuredAt }
}

/** 返回 `undefined` 表示字段非法；`null` 或数字是合法值。 */
function parseMeasuredAt(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return undefined
}

function parseEntry(raw: unknown): StorageEntryView | null {
  if (raw === null || typeof raw !== 'object') return null
  const entry = raw as Record<string, unknown>
  const id = entry.id
  if (typeof id !== 'string' || !isStorageEntryId(id)) return null
  const label = entry.label
  if (typeof label !== 'string') return null
  const bytes = entry.bytes
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return null
  const cleanable = entry.cleanable
  if (cleanable !== 'none' && cleanable !== 'safe' && cleanable !== 'confirm') return null
  return { id, label, bytes: Math.floor(bytes), cleanable }
}

function isStorageEntryId(value: string): value is StorageEntryId {
  return (STORAGE_ORDER as readonly string[]).includes(value)
}

function localLogDate(date: Date): string {
  const year = date.getFullYear().toString().padStart(4, '0')
  const month = (date.getMonth() + 1).toString().padStart(2, '0')
  const day = date.getDate().toString().padStart(2, '0')
  return `${year}-${month}-${day}`
}

const DAILY_LOG = /-(\d{4})-(\d{2})-(\d{2})\.jsonl$/

function isDailyLogFile(name: string): boolean {
  const match = DAILY_LOG.exec(name)
  if (match === null) return false
  const [, year, month, day] = match
  const parsed = new Date(Number(year), Number(month) - 1, Number(day))
  return localLogDate(parsed) === `${String(year)}-${String(month)}-${String(day)}`
}
