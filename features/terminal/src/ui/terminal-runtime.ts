import { signal } from 'nsh'
import type { TerminalRef } from 'nsh/base'
import { appendTerminalOutput } from './terminal-buffer'

export interface TerminalTab {
  readonly id: string
  readonly title: string
  readonly alive: boolean
}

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

export class TerminalRuntime {
  readonly #spawnShell: TerminalSpawn
  readonly #cwd: () => string | null
  readonly tabs = signal<readonly TerminalTab[]>([])
  readonly activeId = signal<string | null>(null)
  readonly #processes = new Map<string, TerminalProcess>()
  readonly #outputs = new Map<string, string>()
  #ref: TerminalRef | null = null
  #serial = 0
  #cols = DEFAULT_COLS
  #rows = DEFAULT_ROWS
  #pollTimer: number | null = null
  #disposed = false

  constructor(spawnShell: TerminalSpawn, cwd: () => string | null = () => null) {
    this.#spawnShell = spawnShell
    this.#cwd = cwd
  }

  readonly active = (): TerminalTab | null => {
    const id = this.activeId()
    if (id === null) return null
    return this.tabs().find((tab) => tab.id === id) ?? null
  }

  open(): string {
    this.#serial += 1
    const id = `terminal-${String(this.#serial)}`
    let process: TerminalProcess | null = null
    let failure: string | null = null
    try {
      process = this.#spawnShell(this.#cwd(), this.#cols, this.#rows)
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
    if (process !== null) this.#processes.set(id, process)
    this.#outputs.set(id, '')
    this.tabs.update((held) => [...held, { id, title: `终端 ${String(this.#serial)}`, alive: process !== null }])
    this.activeId.set(id)
    if (process === null) {
      this.#append(id, `\r\n[无法启动终端：${failure ?? '未知错误'}]\r\n`)
    } else {
      this.#schedulePoll()
    }
    return id
  }

  select(id: string): void {
    if (this.tabs().some((tab) => tab.id === id)) this.activeId.set(id)
  }

  close(id: string): void {
    const target = this.tabs().find((tab) => tab.id === id)
    if (target === undefined) return
    const process = this.#processes.get(id)
    this.#processes.delete(id)
    try {
      process?.close()
    } catch {}
    const held = this.tabs()
    const index = held.findIndex((tab) => tab.id === id)
    const next = held[index + 1] ?? held[index - 1] ?? null
    this.#outputs.delete(id)
    const remaining = held.filter((tab) => tab.id !== id)
    this.tabs.set(remaining)
    if (this.activeId() === id) {
      this.activeId.set(next?.id ?? null)
      if (this.activeId() === null) this.#ref?.reset()
    }
    if (this.#processes.size === 0 && this.#pollTimer !== null) {
      clearTimeout(this.#pollTimer)
      this.#pollTimer = null
    }
  }

  closeActive(): void {
    const id = this.activeId()
    if (id !== null) this.close(id)
  }

  clearActive(): void {
    const id = this.activeId()
    if (id === null) return
    this.#outputs.set(id, '')
    this.#ref?.reset()
  }

  writeInput(text: string): void {
    const id = this.activeId()
    if (id === null) return
    const process = this.#processes.get(id)
    if (process === undefined) return
    try {
      process.write(text)
    } catch (error) {
      this.#append(id, `\r\n[写入终端失败：${String(error)}]\r\n`)
    }
  }

  resizeActive(cols: number, rows: number): void {
    if (!Number.isFinite(cols) || !Number.isFinite(rows)) return
    const width = Math.max(2, Math.min(500, Math.floor(cols)))
    const height = Math.max(2, Math.min(200, Math.floor(rows)))
    this.#cols = width
    this.#rows = height
    const id = this.activeId()
    if (id === null) return
    const process = this.#processes.get(id)
    if (process === undefined) return
    try {
      process.resize(width, height)
    } catch {}
  }

  outputOf(id: string): string {
    return this.#outputs.get(id) ?? ''
  }

  attach(ref: TerminalRef): void {
    this.#ref = ref
    const id = this.activeId()
    if (id === null) return
    ref.reset()
    const output = this.outputOf(id)
    if (output !== '') ref.write(output)
    const process = this.#processes.get(id)
    if (process !== undefined) {
      try {
        process.resize(this.#cols, this.#rows)
      } catch {}
    }
  }

  detach(ref: TerminalRef): void {
    if (this.#ref === ref) this.#ref = null
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    if (this.#pollTimer !== null) {
      clearTimeout(this.#pollTimer)
      this.#pollTimer = null
    }
    for (const process of this.#processes.values()) {
      try {
        process.close()
      } catch {}
    }
    this.#processes.clear()
    this.#outputs.clear()
    this.#ref = null
  }

  #schedulePoll(): void {
    if (this.#disposed || this.#pollTimer !== null || this.#processes.size === 0) return
    this.#pollTimer = setTimeout(() => {
      this.#pollTimer = null
      this.#pollProcesses()
      this.#schedulePoll()
    }, POLL_MS)
  }

  #pollProcesses(): void {
    if (this.#disposed) return
    for (const [id, process] of [...this.#processes.entries()]) {
      let result: TerminalPoll
      try {
        result = process.poll()
      } catch (error) {
        this.#processes.delete(id)
        try {
          process.close()
        } catch {}
        this.#onExit(id, -1, `终端读取失败：${String(error)}`)
        continue
      }
      if (result.output !== '') this.#append(id, result.output)
      if (result.exited) {
        this.#processes.delete(id)
        try {
          process.close()
        } catch {}
        this.#onExit(id, result.exitCode ?? 0)
      }
    }
  }

  #append(id: string, text: string): void {
    if (this.#disposed || !this.#outputs.has(id)) return
    const next = appendTerminalOutput(this.outputOf(id), text)
    this.#outputs.set(id, next)
    if (this.activeId() === id) this.#ref?.write(text)
  }

  #onExit(id: string, code: number, note?: string): void {
    if (this.#disposed) return
    this.#append(id, `\r\n[${note ?? `进程已退出，代码 ${String(code)}`}]\r\n`)
    this.tabs.update((held) => held.map((tab) => (tab.id === id ? { ...tab, alive: false } : tab)))
  }
}
