import { signal } from 'nsh'
import type { TerminalRef } from 'nsh/base'
import { appendTerminalOutput } from './terminal-buffer'

/*
 * 终端会话的归属：原版 PTY/终端实例由 Host 的终端运行时持有，坞标签切走或面板重挂都不销毁。
 * nsh 外壳把 ConPTY 会话（经 poietica-native 的 LocalPty）与每枚标签的回滚文字收在这一只运行时里；
 * 面板只负责画标签和当前画面。进程输出按 16ms 轮询排空，退出与输出收尾后才落「进程已退出」。
 */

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

  /** 进程启动留给外壳注入（ConPTY 会话归外壳）；cwd 每次新开时取当前工作区。 */
  constructor(spawnShell: TerminalSpawn, cwd: () => string | null = () => null) {
    this.#spawnShell = spawnShell
    this.#cwd = cwd
  }

  readonly active = (): TerminalTab | null => {
    const id = this.activeId()
    if (id === null) return null
    return this.tabs().find((tab) => tab.id === id) ?? null
  }

  /** 开一条新的 ConPTY 会话并切到它；坞没有打开时也先收着输出，等面板挂上再回放。 */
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
    } catch {
      // 关闭清理失败不挡住标签退出：会话句柄由原生侧兜底释放。
    }
    this.#outputs.delete(id)
    const held = this.tabs().filter((tab) => tab.id !== id)
    this.tabs.set(held)
    if (this.activeId() === id) {
      this.activeId.set(held.at(-1)?.id ?? null)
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

  /** 清屏但保留进程与标签；下一次回放看到的是空缓冲。 */
  clearActive(): void {
    const id = this.activeId()
    if (id === null) return
    this.#outputs.set(id, '')
    this.#ref?.reset()
  }

  /** 把面板的键盘输入交给当前标签的进程。 */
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

  /** Terminal 组件量到格子数变化时调用：记住尺寸并同步给当前 PTY。 */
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
    } catch {
      // 尺寸同步失败（例如进程刚退出）不打断画面，下一次打开会按新尺寸重建。
    }
  }

  outputOf(id: string): string {
    return this.#outputs.get(id) ?? ''
  }

  /** 面板挂上或切标签时把当前缓冲原样回放进唯一的 Terminal 画面。 */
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
      } catch {
        // 已退出的会话忽略尺寸同步。
      }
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
      } catch {
        // 退出清理时关闭失败交给原生 drop 兜底。
      }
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
        } catch {
          // 原生侧已失效时关闭同样失败，忽略。
        }
        this.#onExit(id, -1, `终端读取失败：${String(error)}`)
        continue
      }
      if (result.output !== '') this.#append(id, result.output)
      if (result.exited) {
        this.#processes.delete(id)
        try {
          process.close()
        } catch {
          // 进程已退出，关闭失败忽略。
        }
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
