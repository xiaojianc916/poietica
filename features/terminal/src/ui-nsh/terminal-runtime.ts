import { signal } from 'nsh'
import type { TerminalRef } from 'nsh/base'
import { appendTerminalOutput } from './terminal-buffer'

/*
 * 终端会话的归属：原版 PTY/终端实例由 Host 的终端运行时持有，坞标签切走或面板重挂都不销毁。
 * nsh 外壳把 cmd.exe 子进程与每枚标签的回滚文字收在这一只运行时里；面板只负责画标签和当前画面。
 * TODO(PTY)：nsh 目前只有管道，没有 ConPTY；交互式全屏程序与密码提示的行为仍与真 PTY 不同。
 */

export interface TerminalTab {
  readonly id: string
  readonly title: string
  readonly alive: boolean
}

type Child = ReturnType<typeof process.spawn>
export type TerminalSpawn = () => Child

export class TerminalRuntime {
  readonly #spawnShell: TerminalSpawn
  readonly tabs = signal<readonly TerminalTab[]>([])
  readonly activeId = signal<string | null>(null)
  readonly #children = new Map<string, Child>()
  readonly #outputs = new Map<string, string>()
  #ref: TerminalRef | null = null
  #serial = 0
  #disposed = false

  /** 进程启动留给外壳注入（cmd.exe 的具体能力归外壳），运行时本身不直接碰 process。 */
  constructor(spawnShell: TerminalSpawn) {
    this.#spawnShell = spawnShell
  }

  readonly active = (): TerminalTab | null => {
    const id = this.activeId()
    if (id === null) return null
    return this.tabs().find((tab) => tab.id === id) ?? null
  }

  /** 开一条新的 cmd.exe 管道会话并切到它；坞没有打开时也先收着输出，等面板挂上再回放。 */
  open(): string {
    this.#serial += 1
    const id = `terminal-${String(this.#serial)}`
    const child = this.#spawnShell()
    this.#children.set(id, child)
    this.#outputs.set(id, '')
    this.tabs.update((held) => [...held, { id, title: `终端 ${String(this.#serial)}`, alive: true }])
    this.activeId.set(id)
    child.on('stdout', (text: string) => this.#append(id, text))
    child.on('stderr', (text: string) => this.#append(id, text))
    child.on('exit', (result: { code?: number | null }) => this.#onExit(id, result.code ?? 0))
    return id
  }

  select(id: string): void {
    if (this.tabs().some((tab) => tab.id === id)) this.activeId.set(id)
  }

  close(id: string): void {
    const target = this.tabs().find((tab) => tab.id === id)
    if (target === undefined) return
    this.#children.get(id)?.kill()
    this.#children.delete(id)
    this.#outputs.delete(id)
    const held = this.tabs().filter((tab) => tab.id !== id)
    this.tabs.set(held)
    if (this.activeId() === id) {
      this.activeId.set(held.at(-1)?.id ?? null)
      if (this.activeId() === null) this.#ref?.reset()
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
    this.#children.get(id)?.write(text)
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
  }

  detach(ref: TerminalRef): void {
    if (this.#ref === ref) this.#ref = null
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    for (const child of this.#children.values()) child.kill()
    this.#children.clear()
    this.#outputs.clear()
    this.#ref = null
  }

  #append(id: string, text: string): void {
    if (this.#disposed || !this.#outputs.has(id)) return
    const next = appendTerminalOutput(this.outputOf(id), text)
    this.#outputs.set(id, next)
    if (this.activeId() === id) this.#ref?.write(text)
  }

  #onExit(id: string, code: number): void {
    if (this.#disposed) return
    this.#children.delete(id)
    this.#append(id, `\r\n[进程已退出，代码 ${String(code)}]\r\n`)
    this.tabs.update((held) => held.map((tab) => (tab.id === id ? { ...tab, alive: false } : tab)))
  }
}
