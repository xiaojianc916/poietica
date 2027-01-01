import { Preferences } from '@poietica/domain-system/contract'
import { readFile, rename, writeFile } from 'fs/promises'
import type { Logger } from '../host/log'

export interface HostState {
  readonly prefs: Preferences
  readonly uiState: Record<string, unknown>
  readonly keymap: Record<string, string | null>
}

type HostStateLog = Pick<Logger, 'warn' | 'error'>

type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

type HostStateParseResult = Parsed<{
  readonly state: HostState
  readonly extra: Record<string, unknown>
  readonly prefsExtra: Record<string, unknown>
}>

type ReadResult =
  | { readonly kind: 'missing' }
  | { readonly kind: 'failed'; readonly error: string }
  | { readonly kind: 'text'; readonly text: string }

const READ_ATTEMPTS = 3
const RETRY_DELAY_MS = 25
const KNOWN_PREFS = new Set(['theme', 'language', 'logLevel', 'general', 'appearance', 'modelPicker', 'updates'])
const KNOWN_STATE_KEYS = new Set(['prefs', 'uiState', 'keymap'])

export function emptyHostState(): HostState {
  return { prefs: Preferences.parse({}), uiState: {}, keymap: {} }
}

export function serializeHostState(
  state: HostState,
  extra: Readonly<Record<string, unknown>> = {},
  prefsExtra: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify(
    { ...extra, prefs: { ...prefsExtra, ...state.prefs }, uiState: state.uiState, keymap: state.keymap },
    null,
    2,
  )
}

export class HostStateFile {
  readonly #file: string
  readonly #log: HostStateLog
  readonly #now: () => number
  #writable = true
  #extra: Record<string, unknown> = {}
  #prefsExtra: Record<string, unknown> = {}
  #savedText: string | null = null
  #skipLogged = false
  #queue: Promise<void> = Promise.resolve()

  constructor(options: { readonly file: string; readonly log: HostStateLog; readonly now?: () => number }) {
    this.#file = options.file
    this.#log = options.log
    this.#now = options.now ?? Date.now
  }

  get writable(): boolean {
    return this.#writable
  }

  async load(): Promise<HostState> {
    const read = await this.#read()
    if (read.kind === 'missing') return this.#accept(emptyHostState(), {}, {})
    if (read.kind === 'failed') {
      this.#log.warn('host state load failed', { error: read.error })
      return this.#protect(emptyHostState(), '宿主状态文件读取失败')
    }
    const json = parseJson(read.text)
    if (!json.ok) {
      this.#log.warn('host state parse failed', { error: json.reason })
      return this.#quarantine()
    }
    const result = parseHostState(json.value)
    if (!result.ok) {
      this.#log.warn('host state schema failed', { reason: result.reason })
      return this.#quarantine()
    }
    return this.#accept(result.value.state, result.value.extra, result.value.prefsExtra)
  }

  save(state: HostState): Promise<void> {
    const run = async (): Promise<void> => {
      if (!this.#writable) {
        if (!this.#skipLogged) {
          this.#skipLogged = true
          this.#log.warn('host state save skipped: storage protected', {})
        }
        return
      }
      const text = serializeHostState(state, this.#extra, this.#prefsExtra)
      if (text === this.#savedText) return
      try {
        const temp = `${this.#file}.tmp`
        await writeFile(temp, text)
        await rename(temp, this.#file)
        this.#savedText = text
      } catch (error) {
        this.#log.warn('host state save failed', { error: String(error) })
      }
    }
    this.#queue = this.#queue.then(run, run)
    return this.#queue
  }

  async #read(): Promise<ReadResult> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return { kind: 'text', text: await readFile(this.#file, 'utf8') }
      } catch (error) {
        if (isMissingFileError(error)) return { kind: 'missing' }
        if (attempt >= READ_ATTEMPTS) return { kind: 'failed', error: String(error) }
        await delay(RETRY_DELAY_MS)
      }
    }
  }

  #accept(state: HostState, extra: Record<string, unknown>, prefsExtra: Record<string, unknown>): HostState {
    this.#writable = true
    this.#skipLogged = false
    this.#extra = extra
    this.#prefsExtra = prefsExtra
    this.#savedText = serializeHostState(state, extra, prefsExtra)
    return state
  }

  #protect(state: HostState, reason: string): HostState {
    this.#writable = false
    this.#extra = {}
    this.#prefsExtra = {}
    this.#savedText = null
    this.#log.error('host state protected', { reason })
    return state
  }

  async #quarantine(): Promise<HostState> {
    const backupPath = `${this.#file}.corrupt-${new Date(this.#now()).toISOString().replace(/[:.]/g, '-')}`
    try {
      await rename(this.#file, backupPath)
    } catch (error) {
      if (isMissingFileError(error)) return this.#accept(emptyHostState(), {}, {})
      this.#log.error('host state quarantine failed', { error: String(error), backupPath })
      return this.#protect(emptyHostState(), '宿主状态文件损坏且无法隔离')
    }
    this.#log.warn('host state quarantined', { backupPath })
    return this.#accept(emptyHostState(), {}, {})
  }
}

function parseJson(text: string): Parsed<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (error) {
    return { ok: false, reason: String(error) }
  }
}

function parseHostState(value: unknown): HostStateParseResult {
  if (!isRecord(value)) return { ok: false, reason: '根节点不是对象' }
  const prefs = parsePrefs(value.prefs)
  if (!prefs.ok) return prefs
  const uiState = parseUiState(value.uiState)
  if (!uiState.ok) return uiState
  const keymap = parseKeymap(value.keymap)
  if (!keymap.ok) return keymap
  const extra = Object.fromEntries(Object.entries(value).filter(([key]) => !KNOWN_STATE_KEYS.has(key)))
  return {
    ok: true,
    value: {
      state: { prefs: prefs.value.prefs, uiState: uiState.value, keymap: keymap.value },
      extra,
      prefsExtra: prefs.value.extra,
    },
  }
}

function parsePrefs(value: unknown): Parsed<{ readonly prefs: Preferences; readonly extra: Record<string, unknown> }> {
  if (value === undefined) return { ok: true, value: { prefs: Preferences.parse({}), extra: {} } }
  const parsed = Preferences.safeParse(value)
  if (!parsed.success) return { ok: false, reason: 'prefs 不符合当前版本结构' }
  const extra = isRecord(value)
    ? Object.fromEntries(Object.entries(value).filter(([key]) => !KNOWN_PREFS.has(key)))
    : {}
  return { ok: true, value: { prefs: parsed.data, extra } }
}

function parseUiState(value: unknown): Parsed<Record<string, unknown>> {
  if (value === undefined) return { ok: true, value: {} }
  if (!isRecord(value)) return { ok: false, reason: 'uiState 不是对象' }
  return { ok: true, value: { ...value } }
}

function parseKeymap(value: unknown): Parsed<Record<string, string | null>> {
  if (value === undefined) return { ok: true, value: {} }
  if (!isRecord(value)) return { ok: false, reason: 'keymap 不是对象' }
  const keymap: Record<string, string | null> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== null && typeof entry !== 'string') return { ok: false, reason: `keymap.${key} 类型无效` }
    keymap[key] = entry
  }
  return { ok: true, value: keymap }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isMissingFileError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'ENOENT') return true
  return /ENOENT|os error 2\b|找不到/i.test(String(error))
}
