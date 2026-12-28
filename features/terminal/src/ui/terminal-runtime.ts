import { batch, computed, signal } from 'nsh'
import type { TerminalRef } from 'nsh/base'
import { appendTerminalOutput } from './terminal-buffer'
import { type TerminalTab, type TerminalTabState, terminalNeighborId, terminalTabsOf } from './terminal-model'

export type { TerminalTab } from './terminal-model'

export interface TerminalPoll {
  readonly output: string
  readonly exited: boolean
  readonly exitCode: number | null
}

export interface TerminalProcess {
  write(data: string): void
  resize(cols: number, rows: number): void
  poll(): TerminalPoll
  close(): void
}

export type TerminalSpawn = (cwd: string | null, cols: number, rows: number) => TerminalProcess

const POLL_MS = 16
const DEFAULT_COLS = 120
const DEFAULT_ROWS = 30

interface TerminalSession {
  readonly id: string
  process: TerminalProcess | null
  status: 'starting' | 'running' | 'exited' | 'failed'
  cols: number
  rows: number
  history: string
  ref: TerminalRef | null
}

function clampSize(cols: number, rows: number): { readonly cols: number; readonly rows: number } | null {
  if (!Number.isFinite(cols) || !Number.isFinite(rows)) return null
  const width = Math.floor(cols)
  const height = Math.floor(rows)
  if (width < 2 || height < 2) return null
  return { cols: Math.min(500, width), rows: Math.min(200, height) }
}

export class TerminalRuntime {
  readonly #spawnShell: TerminalSpawn
  readonly #cwd: () => string | null
  readonly #tabStates = signal<readonly TerminalTabState[]>([])
  readonly tabs = computed<readonly TerminalTab[]>(() => terminalTabsOf(this.#tabStates()))
  readonly activeId = signal<string | null>(null)
  readonly focusRequest = signal(0)
  readonly #sessions = new Map<string, TerminalSession>()
  #serial = 0
  #pollTimer: number | null = null
  #disposed = false

  constructor(spawnShell: TerminalSpawn, cwd: () => string | null = () => null) {
    this.#spawnShell = spawnShell
    this.#cwd = cwd
  }

  open(): string {
    this.#serial += 1
    const id = `terminal-${String(this.#serial)}`
    this.#sessions.set(id, {
      id,
      process: null,
      status: 'starting',
      cols: DEFAULT_COLS,
      rows: DEFAULT_ROWS,
      history: '',
      ref: null,
    })
    batch(() => {
      this.#tabStates.update((held) => [...held, { id, programTitle: '' }])
      this.activeId.set(id)
      this.focusRequest.update((value) => value + 1)
    })
    return id
  }

  select(id: string): void {
    if (!this.#tabStates().some((session) => session.id === id)) return
    batch(() => {
      this.activeId.set(id)
      this.focusRequest.update((value) => value + 1)
    })
  }

  close(id: string): void {
    const session = this.#sessions.get(id)
    if (session === undefined) return
    this.#sessions.delete(id)
    this.#closeProcess(session)
    const held = this.#tabStates()
    const wasActive = this.activeId() === id
    const next = wasActive
      ? terminalNeighborId(
          held.map((one) => one.id),
          id,
        )
      : null
    batch(() => {
      this.#tabStates.set(held.filter((one) => one.id !== id))
      if (wasActive) this.activeId.set(next)
    })
    this.#stopPollIfIdle()
  }

  clearActive(): void {
    const id = this.activeId()
    if (id === null) return
    const session = this.#sessions.get(id)
    if (session === undefined) return
    session.history = ''
    session.ref?.reset()
  }

  writeInput(id: string, text: string): void {
    const session = this.#sessions.get(id)
    if (session === undefined) return
    if (session.status === 'starting') this.#ensureProcess(session)
    const process = session.process
    if (process === null) return
    try {
      process.write(text)
    } catch (error) {
      this.#append(session, `\r\n[写入终端失败：${String(error)}]\r\n`)
    }
  }

  resize(id: string, cols: number, rows: number): void {
    const size = clampSize(cols, rows)
    if (size === null) return
    const session = this.#sessions.get(id)
    if (session === undefined || session.status === 'exited' || session.status === 'failed') return
    session.cols = size.cols
    session.rows = size.rows
    if (session.status === 'starting') {
      // 等 Terminal 首次布局给出真实网格再启动 PTY，避免 ConPTY 先按默认尺寸绘制提示符后再缩放。
      this.#ensureProcess(session)
      return
    }
    try {
      session.process?.resize(size.cols, size.rows)
    } catch {}
  }

  setProgramTitle(id: string, title: string): void {
    const next = title.trim()
    const current = this.#tabStates().find((session) => session.id === id)
    if (current === undefined || current.programTitle === next) return
    this.#tabStates.update((held) =>
      held.map((session) => (session.id === id ? { ...session, programTitle: next } : session)),
    )
  }

  bindRef(id: string, ref: TerminalRef): void {
    const session = this.#sessions.get(id)
    if (session === undefined) return
    session.ref = ref
    ref.reset()
    if (session.history !== '') ref.write(session.history)
    if (session.process !== null) {
      try {
        session.process.resize(session.cols, session.rows)
      } catch {}
    }
  }

  unbindRef(id: string, ref: TerminalRef): void {
    const session = this.#sessions.get(id)
    if (session !== undefined && session.ref === ref) session.ref = null
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    if (this.#pollTimer !== null) {
      clearTimeout(this.#pollTimer)
      this.#pollTimer = null
    }
    for (const session of this.#sessions.values()) this.#closeProcess(session)
    this.#sessions.clear()
    batch(() => {
      this.#tabStates.set([])
      this.activeId.set(null)
    })
  }

  #ensureProcess(session: TerminalSession): void {
    if (this.#disposed || session.status !== 'starting') return
    let process: TerminalProcess | null = null
    let failure: string | null = null
    try {
      process = this.#spawnShell(this.#cwd(), session.cols, session.rows)
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
    if (process === null) {
      session.status = 'failed'
      this.#append(session, `\r\n[无法启动终端：${failure ?? '未知错误'}]\r\n`)
      return
    }
    session.process = process
    session.status = 'running'
    this.#schedulePoll()
  }

  #closeProcess(session: TerminalSession): void {
    const process = session.process
    session.process = null
    if (process === null) return
    this.#closeHandle(process)
  }

  #closeHandle(process: TerminalProcess): void {
    try {
      process.close()
    } catch {}
  }

  #stopPollIfIdle(): void {
    if (this.#pollTimer === null) return
    for (const session of this.#sessions.values()) {
      if (session.process !== null) return
    }
    clearTimeout(this.#pollTimer)
    this.#pollTimer = null
  }

  #schedulePoll(): void {
    if (this.#disposed || this.#pollTimer !== null) return
    let polling = false
    for (const session of this.#sessions.values()) {
      if (session.process !== null) {
        polling = true
        break
      }
    }
    if (!polling) return
    this.#pollTimer = setTimeout(() => {
      this.#pollTimer = null
      this.#pollProcesses()
      this.#schedulePoll()
    }, POLL_MS)
  }

  #pollProcesses(): void {
    if (this.#disposed) return
    for (const session of [...this.#sessions.values()]) this.#pollSession(session)
  }

  #pollSession(session: TerminalSession): void {
    const process = session.process
    if (process === null) return
    let result: TerminalPoll
    try {
      result = process.poll()
    } catch (error) {
      this.#finishProcess(session, process, -1, `终端读取失败：${String(error)}`)
      return
    }
    if (result.output !== '') this.#append(session, result.output)
    if (result.exited) this.#finishProcess(session, process, result.exitCode ?? 0)
  }

  #finishProcess(session: TerminalSession, process: TerminalProcess, code: number, note?: string): void {
    session.process = null
    session.status = 'exited'
    this.#closeHandle(process)
    this.#onExit(session, code, note)
  }

  #append(session: TerminalSession, text: string): void {
    if (this.#disposed || text === '') return
    session.history = appendTerminalOutput(session.history, text)
    const ref = session.ref
    if (ref === null) return
    try {
      ref.write(text)
    } catch {
      session.ref = null
    }
  }

  #onExit(session: TerminalSession, code: number, note?: string): void {
    if (this.#disposed) return
    this.#append(session, `\r\n[${note ?? `进程已退出，代码 ${String(code)}`}]\r\n`)
  }
}
