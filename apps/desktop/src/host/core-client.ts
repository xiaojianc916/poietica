import { createSecretVault, type SecretVault } from '@poietica/feature-secrets/vault'
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { appInfo, type Signal, signal } from 'nsh'
import path from 'path'
import { NativeShell, NativeStorage } from 'poietica-native'
import type { Logger } from './log'
import { spawnCore } from './platform'
import { dpapiCipher } from './secret-cipher'
import { stdinSlices } from './stdin-slices'
import { HostStorage, type StorageClearKind } from './storage'
import { nativeStorageBackend } from './storage-native'

/*
 * Core 客户端：nsh 外壳 ↔ poietica-core.exe 的 stdio JSON-RPC。
 *
 * 帧：Core → Host 为 `\x1e` + 信封 + `\x1f` + 载荷；Host → Core 为纯 JSON 行。
 * 方向：带 method 的是 Core 的请求/通知（请求要应答），只有 id 的是对我们的应答。
 * 生命周期：退出后按退避重启；dispose 之后不再拉起。
 */

const DEFAULT_PREFS = {
  theme: 'system',
  language: 'zh-CN',
  logLevel: 'info',
  general: { sendWithModifier: false, confirmBeforeDelete: true, notifyOnCompletion: true },
  appearance: { density: 'comfortable', reduceMotion: false, messageTimestamps: false },
  modelPicker: { hiddenModels: [], providerOrder: [] },
  updates: { autoCheck: true },
}

export type CoreStatus = 'starting' | 'ready' | 'restarting' | 'failed' | 'stopped'

interface CoreFrame {
  method?: string
  id?: unknown
  params?: unknown
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class CoreClient {
  readonly status: Signal<CoreStatus>
  readonly version: Signal<string>
  /** 第几次重连（就绪时归零）：关于页把「正在重新连接」写成第几次。 */
  readonly attempt: Signal<number>
  readonly #dataRoot: string
  readonly #pending = new Map<number, Pending>()
  readonly #listeners = new Map<string, Set<(params: unknown) => void>>()
  readonly #prefs = {
    ...DEFAULT_PREFS,
    general: { ...DEFAULT_PREFS.general },
    appearance: { ...DEFAULT_PREFS.appearance },
    modelPicker: { hiddenModels: [], providerOrder: [] },
    updates: { ...DEFAULT_PREFS.updates },
  }
  readonly #uiState = new Map<string, unknown>()
  readonly #keymap: Record<string, string | null> = {}
  readonly #hostFile: string
  readonly #vault: SecretVault
  readonly #storage: HostStorage
  #saveTimer: ReturnType<typeof setTimeout> | undefined
  #budgetTimer: ReturnType<typeof setTimeout> | undefined
  #child: ReturnType<typeof process.spawn> | undefined
  #nextId = 1000
  #closed = false
  #attempt = 0
  #retry: ReturnType<typeof setTimeout> | undefined
  readonly #log: Logger

  constructor(options: { dataRoot?: string; log: Logger }) {
    this.status = signal<CoreStatus>('starting')
    this.version = signal('')
    this.attempt = signal(0)
    /* nsh.json 的 dataDir 指向旧 Electron 的 %APPDATA%\Poietica：Core 的 DataLayout 根、
     * Host 状态文件与旧库/omp 会话共用同一数据根。 */
    this.#dataRoot = options.dataRoot ?? process.dataDir ?? fallbackDataRoot()
    const root = this.#dataRoot
    this.#hostFile = path.join(root, 'host.json')
    this.#log = options.log
    this.#vault = createSecretVault({
      file: path.join(root, 'secrets', 'vault.json'),
      cipher: dpapiCipher,
      logger: options.log,
    })
    this.#storage = new HostStorage({
      dataRoot: this.#dataRoot,
      webviewDir: webviewDirOf(),
      log: options.log,
      backend: nativeStorageBackend,
    })
  }

  get dataRoot(): string {
    return this.#dataRoot
  }

  /** 附件库 blob（attachments service 既有布局）：sha 必须是契约里的 64 位十六进制，防路径越界。 */
  async readAttachmentBytes(sha256: string): Promise<Uint8Array> {
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('invalid attachment sha256')
    return readFile(path.join(this.#dataRoot, 'attachments', sha256.slice(0, 2), sha256))
  }

  async start(): Promise<void> {
    this.#closed = false
    await mkdir(this.#dataRoot, { recursive: true })
    await this.#loadHostState()
    this.#spawn()
    this.#scheduleBudgets()
  }

  dispose(): void {
    this.#closed = true
    if (this.#retry !== undefined) clearTimeout(this.#retry)
    if (this.#saveTimer !== undefined) clearTimeout(this.#saveTimer)
    if (this.#budgetTimer !== undefined) clearTimeout(this.#budgetTimer)
    void this.#saveHostState()
    this.#child?.kill()
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('core client disposed'))
    }
    this.#pending.clear()
    this.#listeners.clear()
    this.status.set('stopped')
  }

  on(method: string, listener: (params: unknown) => void): () => void {
    const set = this.#listeners.get(method) ?? new Set()
    set.add(listener)
    this.#listeners.set(method, set)
    return () => set.delete(listener)
  }

  request<T>(method: string, params: unknown = {}): Promise<T> {
    /* 宿主自有方法（偏好、界面记忆、存储页）不进 Core：Electron 主进程那一半在这里补上。 */
    const local = this.#localRequest(method, params)
    if (local !== undefined) return Promise.resolve(local) as Promise<T>
    if (this.#closed) return Promise.reject(new Error('core client disposed'))
    const child = this.#child
    if (child === undefined) return Promise.reject(new Error('core is not running'))
    const id = this.#nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id)
        reject(new Error(`core request timed out: ${method}`))
      }, 30_000)
      this.#pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      })
      const line = `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`
      if (line.length <= 256 * 1024) {
        child.write(line)
      } else {
        void this.#writeLarge(child, line, id, reject)
      }
    })
  }

  /** 大请求（base64 附件）按 256 KB 切片写 stdin：nsh 的等待队列只有 1 MiB，片间留一拍给它消化。 */
  async #writeLarge(
    child: ReturnType<typeof process.spawn>,
    line: string,
    id: number,
    reject: (reason: unknown) => void,
  ): Promise<void> {
    for (const slice of stdinSlices(line)) {
      let attempts = 0
      for (;;) {
        try {
          child.write(slice)
          break
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (attempts >= 200 || !/queue/i.test(message)) {
            this.#pending.delete(id)
            reject(error)
            return
          }
          attempts += 1
          await new Promise<void>((resolve) => setTimeout(resolve, 10))
        }
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }

  #localRequest(method: string, params: unknown): unknown {
    switch (method) {
      case 'prefs.get':
        return this.#prefs
      case 'prefs.update':
        return this.#updatePrefs(params)
      case 'theme.set':
        return this.#setTheme(params)
      case 'uiState.get':
        return { value: this.#uiState.get(String(fieldOf(params, 'key') ?? '')) ?? null }
      case 'uiState.set': {
        this.#uiState.set(String(fieldOf(params, 'key') ?? ''), fieldOf(params, 'value'))
        this.#scheduleSave()
        return {}
      }
      case 'keymap.get':
        return { overrides: this.#keymap }
      case 'keymap.set': {
        const commandId = String(fieldOf(params, 'commandId') ?? '')
        const key = fieldOf(params, 'key')
        if (commandId !== '') this.#keymap[commandId] = typeof key === 'string' ? key : null
        this.#scheduleSave()
        this.#emitLocal('keymap.changed', { overrides: this.#keymap })
        return { overrides: this.#keymap }
      }
      case 'keymap.reset': {
        for (const key of Object.keys(this.#keymap)) delete this.#keymap[key]
        this.#scheduleSave()
        this.#emitLocal('keymap.changed', { overrides: this.#keymap })
        return { overrides: this.#keymap }
      }
      case 'storage.usage':
        return this.#storage.report({ refresh: fieldOf(params, 'refresh') === true })
      case 'storage.clear':
        return this.#storage.clear(storageClearKindOf(fieldOf(params, 'target')))
      case 'storage.openDataFolder':
        return this.#storage.openDataFolder()
      case 'side.subscribe':
      case 'side.unsubscribe':
        return {}
      default:
        return undefined
    }
  }

  #updatePrefs(params: unknown): unknown {
    const patch = recordOf(params, 'patch') ?? {}
    Object.assign(this.#prefs, patch)
    for (const key of ['general', 'appearance', 'modelPicker', 'updates'] as const) {
      const next = patch[key]
      if (next !== null && typeof next === 'object') Object.assign(this.#prefs[key], next)
    }
    this.#emitLocal('prefs.changed', this.#prefs)
    this.#scheduleSave()
    return this.#prefs
  }

  #setTheme(params: unknown): unknown {
    const mode = fieldOf(params, 'mode')
    if (mode === 'light' || mode === 'dark' || mode === 'system') this.#prefs.theme = mode
    this.#emitLocal('prefs.changed', this.#prefs)
    const resolved = mode === 'dark' ? 'dark' : 'light'
    this.#emitLocal('theme.changed', { resolved })
    this.#scheduleSave()
    return { resolved }
  }

  async #loadHostState(): Promise<void> {
    try {
      const text = await readFile(this.#hostFile, 'utf8')
      const parsed: unknown = JSON.parse(text)
      if (parsed !== null && typeof parsed === 'object') this.#applyHostState(parsed)
    } catch {
      /* 第一次启动没有文件、或文件坏了：用默认值，下一次写入会覆盖它。 */
    }
  }

  #applyHostState(parsed: object): void {
    const prefs = Reflect.get(parsed, 'prefs')
    if (prefs !== null && typeof prefs === 'object') this.#updatePrefs({ patch: prefs })
    const uiState = Reflect.get(parsed, 'uiState')
    if (uiState !== null && typeof uiState === 'object') {
      for (const [key, value] of Object.entries(uiState)) this.#uiState.set(key, value)
    }
    const keymap = Reflect.get(parsed, 'keymap')
    if (keymap !== null && typeof keymap === 'object') {
      for (const [key, value] of Object.entries(keymap)) {
        this.#keymap[key] = typeof value === 'string' ? value : null
      }
    }
  }

  #scheduleSave(): void {
    if (this.#saveTimer !== undefined) clearTimeout(this.#saveTimer)
    this.#saveTimer = setTimeout(() => void this.#saveHostState(), 300)
  }

  async #saveHostState(): Promise<void> {
    const payload = {
      prefs: this.#prefs,
      uiState: Object.fromEntries(this.#uiState),
      keymap: this.#keymap,
    }
    try {
      const temp = `${this.#hostFile}.tmp`
      await writeFile(temp, JSON.stringify(payload, null, 2))
      await rename(temp, this.#hostFile)
    } catch (error) {
      this.#log.warn('host state save failed', { error: String(error) })
    }
  }

  #emitLocal(method: string, params: unknown): void {
    for (const listener of this.#listeners.get(method) ?? []) listener(params)
  }

  /* 缓存预算（storage-budget.ts）：启动一分钟后量一次，超出预算清掉，不与首屏抢 I/O。 */
  #scheduleBudgets(): void {
    if (this.#budgetTimer !== undefined) return
    this.#budgetTimer = setTimeout(() => {
      this.#budgetTimer = undefined
      if (this.#closed) return
      void this.#storage
        .enforceBudgets()
        .then((trimmed) => {
          if (trimmed.length > 0) this.#log.info('chromium caches over budget cleared', { trimmed })
        })
        .catch((error: unknown) => this.#log.warn('chromium cache budget failed', { error: String(error) }))
    }, BUDGET_DELAY_MS)
  }

  #spawn(): void {
    const child = spawnCore(this.#dataRoot)
    this.#child = child
    this.status.set(this.#attempt === 0 ? 'starting' : 'restarting')
    this.attempt.set(this.#attempt)
    child.on('stdout', (line) => this.#onLine(line))
    child.on('stderr', (line) => this.#log.warn('core stderr', line.slice(0, 300)))
    child.on('exit', (result) => this.#onExit(result.code ?? result.signal ?? '?'))
  }

  #onLine(line: string): void {
    if (this.#closed) return
    const frameText = line.charCodeAt(0) === 0x1e ? line.slice(1) : line
    const separator = frameText.indexOf('\u001f')
    const envelopeText = separator === -1 ? frameText : frameText.slice(0, separator)
    let envelope: CoreFrame
    try {
      envelope = JSON.parse(envelopeText) as CoreFrame
    } catch {
      this.#log.warn('core bad frame', envelopeText.slice(0, 200))
      return
    }
    const payload = separator === -1 ? undefined : JSON.parse(frameText.slice(separator + 1))
    if (envelope.method !== undefined) this.#onRequest(envelope, payload)
    else if (typeof envelope.id === 'number') this.#onResponse(envelope, payload as CoreFrame | undefined)
  }

  #onRequest(envelope: CoreFrame, payload: unknown): void {
    const method = envelope.method
    if (method === undefined) return
    if (method === 'core.ready') {
      const info = (payload ?? envelope.params ?? {}) as { coreVersion?: string; protocolVersion?: number }
      this.#attempt = 0
      this.attempt.set(0)
      this.version.set(`${info.coreVersion ?? ''} / protocol ${info.protocolVersion ?? '?'}`)
      this.status.set('ready')
    }
    if (typeof envelope.id !== 'number') {
      for (const listener of this.#listeners.get(method) ?? []) listener(payload ?? envelope.params)
      return
    }
    const id = envelope.id
    void Promise.resolve()
      .then(() => this.#hostCall(method, payload ?? envelope.params))
      .then(
        (result) => this.#writeCore({ jsonrpc: '2.0', id, result: result ?? null }),
        (error: unknown) => this.#writeCore({ jsonrpc: '2.0', id, error: errorObjectOf(error) }),
      )
  }

  #writeCore(message: unknown): void {
    if (this.#closed) return
    this.#child?.write(`${JSON.stringify(message)}\n`)
  }

  #onResponse(envelope: CoreFrame, payload: CoreFrame | undefined): void {
    const pending = this.#pending.get(envelope.id as number)
    if (pending === undefined) return
    this.#pending.delete(envelope.id as number)
    clearTimeout(pending.timer)
    /*
     * Core 的应答载荷**就是结果本身**（信封只带 id）；报错在载荷的 `error` 上。
     * 早先按 Host→Core 的 `{ result }` 形状读，结果永远是 undefined，三张表都是空的。
     */
    const error = payload?.error ?? envelope.error
    if (error !== undefined) pending.reject(new Error(error.message ?? 'core request failed'))
    else pending.resolve(payload ?? envelope.result)
  }

  async #hostCall(method: string, params: unknown): Promise<unknown> {
    const value = params as Record<string, unknown> | undefined
    switch (method) {
      case 'secrets.lease': {
        const namespace = String(value?.namespace ?? '')
        return { entries: await this.#vault.lease(namespace) }
      }
      case 'secrets.put': {
        const namespace = String(value?.namespace ?? '')
        const key = String(value?.key ?? '')
        const secret = String(value?.value ?? '')
        await this.#vault.put(namespace, key, secret)
        this.#log.info('secret stored', { namespace, key })
        return {}
      }
      case 'secrets.delete': {
        const namespace = String(value?.namespace ?? '')
        const key = String(value?.key ?? '')
        await this.#vault.delete(namespace, key)
        this.#log.info('secret deleted', { namespace, key })
        return {}
      }
      case 'shell.trashItem': {
        const target = String(value?.path ?? '')
        NativeShell.trash(target)
        return {}
      }
      case 'prefs.get':
        return this.#prefs
      case 'prefs.update': {
        const patch = (value?.patch ?? {}) as Record<string, unknown>
        Object.assign(this.#prefs, patch)
        return this.#prefs
      }
      case 'uiState.get':
        return { value: this.#uiState.get(String(value?.key ?? '')) ?? null }
      case 'uiState.set':
        this.#uiState.set(String(value?.key ?? ''), value?.value)
        return {}
      default:
        throw new Error(`unhandled host call: ${method}`)
    }
  }

  #onExit(reason: number | string): void {
    if (this.#closed) return
    this.#child = undefined
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('core exited'))
    }
    this.#pending.clear()
    this.#attempt += 1
    if (this.#attempt > 5) {
      this.status.set('failed')
      return
    }
    this.status.set('restarting')
    this.#retry = setTimeout(() => this.#spawn(), Math.min(4000, 250 * 2 ** this.#attempt))
    this.#log.warn('core exited; restarting', { reason, attempt: this.#attempt })
  }
}

function errorObjectOf(error: unknown): {
  code: number
  message: string
  data?: { code: string; message: string }
} {
  const message = error instanceof Error ? error.message : String(error)
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string' && code !== '') {
    return { code: -32000, message, data: { code, message } }
  }
  return { code: -32000, message }
}

function recordOf(value: unknown, key: string): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const found = Reflect.get(value, key)
  return found !== null && typeof found === 'object' ? (found as Record<string, unknown>) : undefined
}

function fieldOf(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object') return undefined
  return Reflect.get(value, key)
}

function storageClearKindOf(value: unknown): StorageClearKind {
  if (value === 'cache' || value === 'logs' || value === 'browser') return value
  throw new Error(`unknown storage target: ${String(value)}`)
}

const BUDGET_DELAY_MS = 60_000

function fallbackDataRoot(): string {
  const appData = process.env.APPDATA
  if (appData !== undefined && appData !== '') return path.join(appData, 'Poietica')
  throw new Error('process.dataDir 和 APPDATA 都不可用，无法确定数据根')
}

/* nsh 的 WebView2 profile 在 %LOCALAPPDATA%\<app id>\WebView2（cache_dir/<app id>）：由引擎报出，
 * 不随 dataDir 改名。 */
function webviewDirOf(): string | null {
  const profile = NativeStorage.webviewProfileDir()
  if (profile !== null) return profile
  const localAppData = process.env.LOCALAPPDATA
  const appId = appInfo().id
  if (localAppData !== undefined && localAppData !== '' && appId !== null && appId !== '') {
    return path.join(localAppData, appId, 'WebView2')
  }
  return null
}
