import { signal } from 'nsh'

/*
 * 文件页的会话：列目录、读文件正文。路径都是工作区相对路径，越界由 Core 拒绝。
 */

export interface FilesCore {
  request<T>(method: string, params?: unknown): Promise<T>
  on?(method: string, listener: (params: unknown) => void): () => void
}

export interface FileEntryView {
  readonly name: string
  readonly path: string
  readonly kind: 'file' | 'directory'
  readonly ignored: boolean
}

export interface FileTextView {
  readonly path: string
  readonly text: string
  readonly truncated: boolean
  readonly size: number
}

/** 右坞「文件预览」里的一格改动：这一轮把这个文件从 before 改成 after（before/after 为 null 表示那时不存在 / 已删除）。 */
export interface TurnDiffView {
  readonly turn: number
  readonly path: string
  readonly before: string | null
  readonly after: string | null
  readonly binary: boolean
}

export class FilesSession {
  readonly path = signal('')
  readonly entries = signal<readonly FileEntryView[]>([])
  readonly truncated = signal(false)
  readonly file = signal<FileTextView | null>(null)
  /** 由回合改动条打开的那一格 diff；在场时查看器画改动而不是文件全文。 */
  readonly turnDiff = signal<TurnDiffView | null>(null)
  readonly binary = signal(false)
  readonly image = signal(false)
  readonly error = signal<string | null>(null)
  readonly dirs = signal<ReadonlyMap<string, readonly FileEntryView[]>>(new Map())
  readonly expanded = signal<ReadonlySet<string>>(new Set())
  readonly #core: FilesCore
  readonly #unsubscribes: (() => void)[] = []
  #workspaceId: string
  #closed = false

  constructor(core: FilesCore, workspaceId: string) {
    this.#core = core
    this.#workspaceId = workspaceId
    if (core.on !== undefined)
      this.#unsubscribes.push(core.on('files.changed', (params) => this.onFilesChanged(params)))
  }

  async start(): Promise<void> {
    await this.loadDir('')
    await this.open('')
  }

  /** 树：读一个目录并记进 dirs；展开/收起只在这一层做，不动预览。 */
  async loadDir(path: string): Promise<void> {
    try {
      const result = await this.#core.request<{
        path: string
        entries: readonly FileEntryView[]
        truncated: boolean
      }>('files.list', { workspaceId: this.#workspaceId, path })
      if (this.#closed) return
      const next = new Map(this.dirs())
      next.set(path, result.entries)
      this.dirs.set(next)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
    }
  }

  async toggleDir(path: string): Promise<void> {
    const held = new Set(this.expanded())
    if (held.has(path)) {
      held.delete(path)
      this.expanded.set(held)
      return
    }
    if (!this.dirs().has(path)) await this.loadDir(path)
    held.add(path)
    this.expanded.set(held)
  }

  entriesOf(path: string): readonly FileEntryView[] {
    return this.dirs().get(path) ?? []
  }

  dispose(): void {
    this.#closed = true
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
  }

  /** 工作区里有文件变了（files.changed，去抖后合并）：重读受影响的那一格与已展开的目录。 */
  onFilesChanged(params: unknown): void {
    if (this.#closed) return
    const event = params as { readonly workspaceId?: string; readonly paths?: readonly string[] | null }
    if (event.workspaceId !== this.#workspaceId) return
    const paths = event.paths
    const affected = (target: string): boolean => {
      if (paths === null || paths === undefined) return true
      if (target === '') return true
      return paths.some(
        (changed) => changed === target || changed.startsWith(`${target}/`) || target.startsWith(`${changed}/`),
      )
    }
    const opened = this.file()
    if (opened !== null && affected(opened.path)) void this.openFile(opened.path)
    const current = this.path()
    if (affected(current)) void this.refreshCurrent()
    for (const dir of this.expanded()) {
      if (dir !== current && affected(dir)) void this.loadDir(dir)
    }
  }

  async refreshCurrent(): Promise<void> {
    const path = this.path()
    try {
      const result = await this.#core.request<{
        path: string
        entries: readonly FileEntryView[]
        truncated: boolean
      }>('files.list', { workspaceId: this.#workspaceId, path })
      if (this.#closed || path !== this.path()) return
      this.entries.set(result.entries)
      this.truncated.set(result.truncated)
      this.error.set(null)
    } catch (error) {
      if (!this.#closed) this.error.set(messageOf(error))
    }
  }

  setWorkspace(workspaceId: string): void {
    if (this.#workspaceId === workspaceId) return
    this.#workspaceId = workspaceId
    this.turnDiff.set(null)
    void this.open('')
  }

  /** 由状态/回合改动入口放进一格的差量；查看器优先画它。 */
  setTurnDiff(diff: TurnDiffView | null): void {
    this.turnDiff.set(diff)
  }

  /** 打开一个目录（空串是工作区根），并清掉选中的文件。 */
  async open(path: string): Promise<void> {
    this.file.set(null)
    this.binary.set(false)
    this.image.set(false)
    try {
      const result = await this.#core.request<{
        path: string
        entries: readonly FileEntryView[]
        truncated: boolean
      }>('files.list', { workspaceId: this.#workspaceId, path })
      if (this.#closed) return
      this.path.set(result.path)
      this.entries.set(result.entries)
      this.truncated.set(result.truncated)
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
    }
  }

  async openEntry(entry: FileEntryView): Promise<void> {
    if (entry.kind === 'directory') {
      await this.open(entry.path)
      return
    }
    await this.openFile(entry.path)
  }

  async openFile(path: string): Promise<void> {
    this.turnDiff.set(null)
    try {
      const result = await this.#core.request<
        | { kind: 'text'; path: string; text: string; truncated: boolean; size: number }
        | { kind: 'image'; path: string; size: number }
        | { kind: 'binary'; path: string; size: number }
      >('files.read', { workspaceId: this.#workspaceId, path })
      if (this.#closed) return
      this.binary.set(result.kind === 'binary')
      this.image.set(result.kind === 'image')
      this.file.set(
        result.kind === 'text'
          ? { path: result.path, text: result.text, truncated: result.truncated, size: result.size }
          : null,
      )
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
    }
  }

  /** 上一级；已经在根目录时留在根。 */
  async up(): Promise<void> {
    const current = this.path()
    if (current === '') return
    const cut = Math.max(current.lastIndexOf('/'), current.lastIndexOf('\\'))
    await this.open(cut <= 0 ? '' : current.slice(0, cut))
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
