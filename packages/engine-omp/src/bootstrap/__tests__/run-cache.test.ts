import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { noopLogger } from '@poietica/foundation'
import { reclaimBrowserRunCaches } from '../run-cache'

const SCOPE = '483463b4609d9c85'

function workspace(): { root: string; profile: string; dispose: () => void } {
  const root = mkdtempSync(path.join(tmpdir(), 'run-cache-'))
  const profile = path.join(root, 'run', 'daemons', SCOPE, 'omp.browser.headless.profile')
  mkdirSync(path.join(profile, 'Cache', 'Cache_Data'), { recursive: true })
  mkdirSync(path.join(profile, 'Default', 'Code Cache', 'js'), { recursive: true })
  mkdirSync(path.join(profile, 'Default', 'Local Storage'), { recursive: true })
  writeFileSync(path.join(profile, 'Cache', 'Cache_Data', 'f_000001'), Buffer.alloc(4096))
  writeFileSync(path.join(profile, 'Default', 'Code Cache', 'js', 'x'), Buffer.alloc(2048))
  writeFileSync(path.join(profile, 'Default', 'Local Storage', 'ls'), Buffer.alloc(512))
  writeFileSync(path.join(profile, 'Cookies'), Buffer.alloc(256))
  writeFileSync(path.join(profile, 'Preferences'), '{}')
  return { root, profile, dispose: () => rmSync(root, { recursive: true, force: true }) }
}

function withBroker(dir: string, pid: number): void {
  writeFileSync(path.join(path.dirname(dir), 'broker.pid'), String(pid))
}

describe('浏览器 daemon profile 缓存回收', () => {
  test('daemon 不在了：只删缓存层，Cookies / Local Storage / Preferences 一个不动', async () => {
    const w = workspace()
    const reclaimed = await reclaimBrowserRunCaches(w.root, noopLogger)
    expect(reclaimed.dirs).toBe(2) // Cache + Default/Code Cache
    expect(reclaimed.bytes).toBe(4096 + 2048)
    expect(existsSync(path.join(w.profile, 'Cache'))).toBe(false)
    expect(existsSync(path.join(w.profile, 'Default', 'Code Cache'))).toBe(false)
    expect(existsSync(path.join(w.profile, 'Default', 'Local Storage', 'ls'))).toBe(true)
    expect(existsSync(path.join(w.profile, 'Cookies'))).toBe(true)
    expect(existsSync(path.join(w.profile, 'Preferences'))).toBe(true)
    w.dispose()
  })

  test('daemon 还活着（broker.pid 是本进程）：整份 profile 都不碰', async () => {
    const w = workspace()
    withBroker(w.profile, process.pid)
    expect(await reclaimBrowserRunCaches(w.root, noopLogger)).toEqual({ dirs: 0, bytes: 0 })
    expect(existsSync(path.join(w.profile, 'Cache', 'Cache_Data', 'f_000001'))).toBe(true)
    w.dispose()
  })

  test('run/daemons 还不存在：安静返回', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'run-cache-empty-'))
    expect(await reclaimBrowserRunCaches(root, noopLogger)).toEqual({ dirs: 0, bytes: 0 })
    rmSync(root, { recursive: true, force: true })
  })
})

describe('browser-profiles（omp 拉起本机 Chrome 的 user-data-dir）', () => {
  function profileWorkspace(): { root: string; profile: string; dispose: () => void } {
    const root = mkdtempSync(path.join(tmpdir(), 'run-cache-chrome-'))
    const profile = path.join(root, 'browser-profiles', 'chrome-f1ae34dd9ad271ba')
    mkdirSync(path.join(profile, 'optimization_guide_model_store'), { recursive: true })
    mkdirSync(path.join(profile, 'component_crx_cache'), { recursive: true })
    mkdirSync(path.join(profile, 'hyphen-data'), { recursive: true })
    mkdirSync(path.join(profile, 'Default', 'Local Storage'), { recursive: true })
    mkdirSync(path.join(profile, 'Default', 'IndexedDB'), { recursive: true })
    writeFileSync(path.join(profile, 'optimization_guide_model_store', 'm'), Buffer.alloc(8192))
    writeFileSync(path.join(profile, 'component_crx_cache', 'c'), Buffer.alloc(4096))
    writeFileSync(path.join(profile, 'hyphen-data', 'h'), Buffer.alloc(1024))
    writeFileSync(path.join(profile, 'BrowserMetrics-spare.pma'), Buffer.alloc(2048))
    writeFileSync(path.join(profile, 'Default', 'Local Storage', 'ls'), Buffer.alloc(512))
    writeFileSync(path.join(profile, 'Default', 'IndexedDB', 'idb'), Buffer.alloc(512))
    writeFileSync(path.join(profile, 'Cookies'), Buffer.alloc(256))
    return { root, profile, dispose: () => rmSync(root, { recursive: true, force: true }) }
  }

  test('没有 SingletonLock：删组件缓存与指标文件，登录态与站点数据不动', async () => {
    const w = profileWorkspace()
    expect(await reclaimBrowserRunCaches(w.root, noopLogger)).toEqual({
      dirs: 4,
      bytes: 8192 + 4096 + 1024 + 2048,
    })
    expect(existsSync(path.join(w.profile, 'optimization_guide_model_store'))).toBe(false)
    expect(existsSync(path.join(w.profile, 'Default', 'Local Storage', 'ls'))).toBe(true)
    expect(existsSync(path.join(w.profile, 'Default', 'IndexedDB', 'idb'))).toBe(true)
    expect(existsSync(path.join(w.profile, 'Cookies'))).toBe(true)
    w.dispose()
  })

  test('Chrome 还活着（SingletonLock 是本进程）：整份 profile 都不碰', async () => {
    const w = profileWorkspace()
    writeFileSync(path.join(w.profile, 'SingletonLock'), `somebody-${String(process.pid)}`)
    expect(await reclaimBrowserRunCaches(w.root, noopLogger)).toEqual({ dirs: 0, bytes: 0 })
    expect(existsSync(path.join(w.profile, 'component_crx_cache', 'c'))).toBe(true)
    w.dispose()
  })

  test('锁在但 pid 读不出来（别的形态）：按在跑处理，不碰', async () => {
    const w = profileWorkspace()
    writeFileSync(path.join(w.profile, 'SingletonLock'), 'garbage')
    expect(await reclaimBrowserRunCaches(w.root, noopLogger)).toEqual({ dirs: 0, bytes: 0 })
    w.dispose()
  })
})
