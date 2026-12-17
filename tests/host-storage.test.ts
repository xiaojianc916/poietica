import { describe, expect, test } from 'bun:test'
import type { Dirent } from 'node:fs'
import { link, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { logger } from '../apps/desktop/src/host/log'
import { HostStorage, type StorageBackend, type StorageScanJob } from '../apps/desktop/src/host/storage'

const K = 1024
const NOW = new Date(2026, 4, 8, 12, 0).getTime()
const TODAY_LOG = 'main-2026-05-08.jsonl'
const OLD_LOG = 'main-2000-01-01.jsonl'
const KEEP_FILE = 'keep.txt'

function pathKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/^\\\\\?\\/, '')
    .replace(/[\\/]+$/, '')
}

/* 与 NativeStorage 同口径的真实文件系统后端：共享文件数上限与硬链接去重。 */
interface NodeScan {
  files: number
  readonly seen: Set<string>
  readonly maxFiles: number
}

async function nodeFileBytes(file: string, scan: NodeScan): Promise<number> {
  try {
    const info = await stat(file, { bigint: true })
    if (info.nlink > 1n) {
      const id = `${String(info.dev)}:${String(info.ino)}`
      if (scan.seen.has(id)) return 0
      scan.seen.add(id)
    }
    return Number(info.size)
  } catch {
    return 0
  }
}

async function nodeSizeOf(target: string, skip: ReadonlySet<string>, scan: NodeScan): Promise<number> {
  if (scan.files >= scan.maxFiles || skip.has(pathKey(target))) return 0
  let entries: Dirent[]
  try {
    entries = await readdir(target, { withFileTypes: true })
  } catch {
    return 0
  }
  let total = 0
  for (const entry of entries) {
    if (scan.files >= scan.maxFiles) return total
    const full = path.join(target, entry.name)
    if (entry.isDirectory()) {
      total += await nodeSizeOf(full, skip, scan)
    } else {
      scan.files += 1
      total += await nodeFileBytes(full, scan)
    }
  }
  return total
}

function nodeBackend(opened: string[]): StorageBackend {
  const backend: StorageBackend = {
    async measure(jobs: readonly StorageScanJob[], maxFiles: number): Promise<number[]> {
      const scan: NodeScan = { files: 0, seen: new Set(), maxFiles }
      const results: number[] = []
      for (const job of jobs) {
        const skip = new Set(job.skip.map(pathKey))
        let total = 0
        for (const root of job.paths) total += await nodeSizeOf(root, skip, scan)
        results.push(total)
      }
      return results
    },
    async removeTrees(paths: readonly string[]): Promise<void> {
      for (const target of paths) await rm(target, { recursive: true, force: true })
    },
    openFolder(target: string): void {
      opened.push(target)
    },
  }
  return backend
}

async function put(root: string, relative: string, bytes: number): Promise<void> {
  const file = path.join(root, relative)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, Buffer.alloc(bytes, 0))
}

async function makeTree(budget?: { readonly httpCacheBytes: number; readonly codeCacheBytes: number }) {
  const dir = await mkdtemp(path.join(tmpdir(), 'poietica-storage-'))
  const root = path.join(dir, 'data')
  const webview = path.join(root, 'WebView2')
  await put(root, 'omp/agent/sessions/-proj-/x.jsonl', 3 * K)
  await put(root, 'omp/agent/blobs/abc', 1 * K)
  await link(path.join(root, 'omp/agent/blobs/abc'), path.join(root, 'omp/agent/blobs/abc.png'))
  await put(root, 'omp/config.yml', 1 * K)
  await put(root, 'native-home/n.bin', 1 * K)
  await put(root, 'core/poietica.db', 2 * K)
  await put(root, 'attachments/a.bin', 4 * K)
  await put(root, 'checkpoints/abc.git/HEAD', 2 * K)
  await put(root, 'tools/t.bin', 2 * K)
  await put(root, `logs/${TODAY_LOG}`, 1 * K)
  await put(root, `logs/${OLD_LOG}`, 2 * K)
  await put(root, `logs/${KEEP_FILE}`, 1 * K)
  await put(webview, 'EBWebView/Default/Cache/c.bin', 5 * K)
  await put(webview, 'EBWebView/Default/Code Cache/cc.bin', 1 * K)
  await put(webview, 'EBWebView/Default/GPUCache/g.bin', 1 * K)
  await put(webview, 'EBWebView/Default/Local Storage/ls.bin', 2 * K)
  await put(webview, 'EBWebView/Default/Network/Cookies', 3 * K)
  await put(webview, 'EBWebView/Default/other.bin', 1 * K)
  const opened: string[] = []
  const storage = new HostStorage({
    dataRoot: root,
    webviewDir: webview,
    log: logger,
    backend: nodeBackend(opened),
    now: () => NOW,
    ...(budget === undefined ? {} : { budget }),
  })
  return { dir, root, webview, storage, opened, dispose: () => rm(dir, { recursive: true, force: true }) }
}

function totalsOf(usage: Awaited<ReturnType<HostStorage['report']>>): Record<string, number> {
  return Object.fromEntries(usage.entries.map((entry) => [entry.id, entry.bytes]))
}

const EXPECTED_TOTALS: Record<string, number> = {
  conversations: 4 * K,
  database: 2 * K,
  attachments: 4 * K,
  checkpoints: 2 * K,
  'omp-other': 1 * K,
  tools: 3 * K,
  logs: 4 * K,
  'kernel-cache': 6 * K,
  'browser-data': 7 * K,
  'kernel-state': 0,
}

describe('host storage', () => {
  test('measures every ledger entry with hard-link deduplication and caches the result', async () => {
    const tree = await makeTree()
    try {
      const usage = await tree.storage.report()
      expect(usage.measuredAt).toBe(NOW)
      expect(totalsOf(usage)).toEqual(EXPECTED_TOTALS)
      expect(usage.entries.map((entry) => entry.label)).toEqual([
        '聊天',
        'Agent 数据',
        '附件',
        '检查点',
        'Agent 数据',
        '内置工具',
        '日志',
        '浏览器缓存',
        '浏览器数据',
        '浏览器数据',
      ])
      const cache = await readFile(path.join(tree.root, 'storage-usage.json'), 'utf8')
      expect(JSON.parse(cache)).toMatchObject({ measuredAt: NOW })

      /* 第二次默认读缓存，不再走目录；refresh 才重扫。 */
      await rm(path.join(tree.root, 'attachments'), { recursive: true, force: true })
      const cached = await tree.storage.report()
      expect(totalsOf(cached).attachments).toBe(4 * K)
      const refreshed = await tree.storage.report({ refresh: true })
      expect(totalsOf(refreshed).attachments).toBe(0)
    } finally {
      await tree.dispose()
    }
  })

  test('clears old logs, cache and browser site data and recomputes after refresh', async () => {
    const tree = await makeTree()
    try {
      await tree.storage.report()

      const logs = await tree.storage.clear('logs')
      expect(logs.freedBytes).toBe(2 * K)
      const logNames = await readdir(path.join(tree.root, 'logs'))
      expect(logNames.sort()).toEqual([KEEP_FILE, TODAY_LOG].sort())

      const cache = await tree.storage.clear('cache')
      expect(cache.freedBytes).toBe(6 * K)
      await expect(stat(path.join(tree.webview, 'EBWebView/Default/Cache'))).rejects.toThrow()
      await expect(stat(path.join(tree.webview, 'EBWebView/Default/GPUCache'))).resolves.toBeTruthy()

      const browser = await tree.storage.clear('browser')
      expect(browser.freedBytes).toBe(5 * K)
      await expect(stat(path.join(tree.webview, 'EBWebView/Default/Network'))).rejects.toThrow()
      await expect(stat(path.join(tree.webview, 'EBWebView/Default/Local Storage'))).rejects.toThrow()
      await expect(stat(path.join(tree.webview, 'EBWebView/Default/other.bin'))).resolves.toBeTruthy()

      const after = await tree.storage.report({ refresh: true })
      const totals = totalsOf(after)
      expect(totals.logs).toBe(2 * K)
      expect(totals['kernel-cache']).toBe(0)
      expect(totals['browser-data']).toBe(2 * K)
    } finally {
      await tree.dispose()
    }
  })

  test('enforces webview cache budgets and clears only over-budget directories', async () => {
    const over = await makeTree({ httpCacheBytes: 3 * K, codeCacheBytes: 512 })
    try {
      expect(await over.storage.enforceBudgets()).toEqual(['webview:http', 'webview:code'])
      await expect(stat(path.join(over.webview, 'EBWebView/Default/Cache'))).rejects.toThrow()
      await expect(stat(path.join(over.webview, 'EBWebView/Default/Code Cache'))).rejects.toThrow()
      await expect(stat(path.join(over.webview, 'EBWebView/Default/GPUCache'))).resolves.toBeTruthy()
      expect(await over.storage.enforceBudgets()).toEqual([])
    } finally {
      await over.dispose()
    }

    /* HTTP 1.25 倍容差：正好等于 5K 不清。 */
    const within = await makeTree({ httpCacheBytes: 4 * K, codeCacheBytes: 1 * K })
    try {
      expect(await within.storage.enforceBudgets()).toEqual([])
      await expect(stat(path.join(within.webview, 'EBWebView/Default/Cache'))).resolves.toBeTruthy()
      await expect(stat(path.join(within.webview, 'EBWebView/Default/Code Cache'))).resolves.toBeTruthy()
    } finally {
      await within.dispose()
    }
  })

  test('opens the data folder through the backend', async () => {
    const tree = await makeTree()
    try {
      await tree.storage.openDataFolder()
      expect(tree.opened).toEqual([tree.root])
    } finally {
      await tree.dispose()
    }
  })
})
