import { type StorageEntry, type StorageEntryId, StorageUsage } from '@poietica/feature-platform/contract'
import { localLogDate, logDateOfName } from '@poietica/logging/log-date'
import { type DataLayout, dataLayout } from '@poietica/runtime-layout/data-layout'
import { CHROMIUM_CODE_CACHE_BYTES, CHROMIUM_HTTP_CACHE_BYTES } from '@poietica/runtime-layout/storage-budget'
import { mkdir, readdir, readFile, rename, writeFile } from 'fs/promises'
import path from 'path'
import type { Logger } from './log'

export type StorageClearKind = 'cache' | 'logs' | 'browser'

export interface StorageUsageView {
  readonly entries: readonly StorageEntry[]
  readonly measuredAt: number | null
}

export interface StorageScanJob {
  readonly paths: readonly string[]
  readonly skip: readonly string[]
}

export interface StorageBackend {
  measure(jobs: readonly StorageScanJob[], maxFiles: number): Promise<readonly number[]>
  removeTrees(paths: readonly string[]): Promise<void>
  openFolder(path: string): Promise<void>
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
})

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

interface ScanGroup extends StorageScanJob {
  readonly id: StorageEntryId
}

function ebWebViewDir(webviewDir: string): string {
  return path.join(webviewDir, WEBVIEW_ROOT)
}

function webviewProfile(webviewDir: string): string {
  return path.join(ebWebViewDir(webviewDir), webviewDefault)
}

function webviewCachePaths(webviewDir: string): readonly [string, string] {
  const profile = webviewProfile(webviewDir)
  return [path.join(profile, WEBVIEW_CACHE_NAMES[0]), path.join(profile, WEBVIEW_CACHE_NAMES[1])]
}

function webviewBrowserDataPaths(webviewDir: string): string[] {
  const profile = webviewProfile(webviewDir)
  return WEBVIEW_BROWSER_DATA_NAMES.map((name) => path.join(profile, name))
}

export class HostStorage {
  readonly #layout: DataLayout
  readonly #webviewDir: string | null
  readonly #log: Logger
  readonly #backend: StorageBackend
  readonly #maxFiles: number
  readonly #now: () => number
  readonly #budget: StorageBudget
  #usageLoaded: Promise<StorageUsageView | null> | null = null
  #scanning: Promise<StorageUsageView> | null = null

  constructor(options: HostStorageOptions) {
    this.#layout = dataLayout(options.dataRoot)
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

  async report(options?: { readonly refresh?: boolean }): Promise<StorageUsageView> {
    if (options?.refresh === true) return this.#fresh()
    this.#usageLoaded ??= this.#loadCached()
    const cached = await this.#usageLoaded
    if (cached === null || cached.measuredAt === null) return this.#fresh()
    return cached
  }

  async clear(kind: StorageClearKind): Promise<Record<string, never>> {
    if (kind === 'cache') return this.#clearCache()
    if (kind === 'logs') return this.#clearLogs()
    return this.#clearBrowserData()
  }

  async openDataFolder(): Promise<Record<string, never>> {
    await this.#backend.openFolder(this.#layout.root)
    return {}
  }

  #fresh(): Promise<StorageUsageView> {
    const scanned = this.#refreshCache()
    this.#usageLoaded = scanned.catch(() => null)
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

  #scanGroups(): readonly ScanGroup[] {
    const layout = this.#layout
    const cachePaths = this.#webviewDir === null ? [] : webviewCachePaths(this.#webviewDir)
    const browserPaths = this.#webviewDir === null ? [] : [ebWebViewDir(this.#webviewDir)]
    const sessionsDir = path.join(layout.ompAgentDir, 'sessions')
    return [
      { id: 'conversations', paths: [sessionsDir, layout.ompBlobsDir], skip: [] },
      { id: 'database', paths: [layout.coreDir], skip: [] },
      { id: 'attachments', paths: [layout.attachmentsDir], skip: [] },
      { id: 'checkpoints', paths: [layout.checkpointsDir], skip: [] },
      { id: 'omp-other', paths: [layout.ompRoot], skip: [sessionsDir, layout.ompBlobsDir] },
      { id: 'tools', paths: [layout.toolsDir, layout.nativeHomeDir], skip: [] },
      { id: 'logs', paths: [layout.logsDir], skip: [] },
      { id: 'kernel-cache', paths: cachePaths, skip: [] },
      { id: 'browser-data', paths: browserPaths, skip: cachePaths },
    ]
  }

  async #scanAndCache(): Promise<StorageUsageView> {
    const groups = this.#scanGroups()
    const measured = await this.#backend.measure(groups, this.#maxFiles)
    const usage: StorageUsageView = {
      entries: groups.map((group, index) => ({
        id: group.id,
        label: STORAGE_LABELS[group.id],
        bytes: Math.max(0, Math.floor(measured[index] ?? 0)),
      })),
      measuredAt: this.#now(),
    }
    await this.#saveCached(usage)
    return usage
  }

  async #loadCached(): Promise<StorageUsageView | null> {
    let text: string
    try {
      text = await readFile(this.#layout.storageUsageFile, 'utf8')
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
    const result = StorageUsage.safeParse(parsed)
    if (!result.success) {
      this.#log.warn('storage usage cache has an invalid shape')
      return null
    }
    return { entries: result.data.entries, measuredAt: result.data.measuredAt ?? null }
  }

  async #saveCached(usage: StorageUsageView): Promise<void> {
    const temp = `${this.#layout.storageUsageFile}.tmp`
    try {
      await mkdir(this.#layout.root, { recursive: true })
      await writeFile(temp, JSON.stringify(usage, null, 2))
      await rename(temp, this.#layout.storageUsageFile)
    } catch (error) {
      this.#log.warn('storage usage cache save failed', { error: String(error) })
    }
  }

  async enforceBudgets(): Promise<readonly string[]> {
    if (this.#webviewDir === null) return []
    const [http, code] = webviewCachePaths(this.#webviewDir)
    const [httpBytes = 0, codeBytes = 0] = await this.#backend.measure(
      [
        { paths: [http], skip: [] },
        { paths: [code], skip: [] },
      ],
      this.#maxFiles,
    )
    const trimmed: string[] = []
    if (httpBytes > this.#budget.httpCacheBytes * HTTP_OVERSHOOT) {
      await this.#backend.removeTrees([http])
      trimmed.push('webview:http')
    }
    if (codeBytes > this.#budget.codeCacheBytes) {
      await this.#backend.removeTrees([code])
      trimmed.push('webview:code')
    }
    return trimmed
  }

  async #clearCache(): Promise<Record<string, never>> {
    if (this.#webviewDir !== null) await this.#backend.removeTrees(webviewCachePaths(this.#webviewDir))
    return {}
  }

  async #clearLogs(): Promise<Record<string, never>> {
    const logsDir = this.#layout.logsDir
    const today = localLogDate(new Date(this.#now()))
    let names: string[] = []
    try {
      names = await readdir(logsDir)
    } catch {
      names = []
    }
    const doomed = names
      .filter((name) => {
        const date = logDateOfName(name)
        return date !== undefined && date !== today
      })
      .map((name) => path.join(logsDir, name))
    if (doomed.length > 0) await this.#backend.removeTrees(doomed)
    return {}
  }

  async #clearBrowserData(): Promise<Record<string, never>> {
    if (this.#webviewDir !== null) {
      await this.#backend.removeTrees(webviewBrowserDataPaths(this.#webviewDir))
    }
    return {}
  }
}
