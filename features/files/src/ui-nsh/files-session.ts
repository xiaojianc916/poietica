import { signal } from 'nsh'

/*
 * 文件页的会话：列目录、读文件正文。路径都是工作区相对路径，越界由 Core 拒绝。
 */

export interface FilesCore {
  request<T>(method: string, params?: unknown): Promise<T>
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

export class FilesSession {
  readonly path = signal('')
  readonly entries = signal<readonly FileEntryView[]>([])
  readonly truncated = signal(false)
  readonly file = signal<FileTextView | null>(null)
  readonly binary = signal(false)
  readonly image = signal(false)
  readonly error = signal<string | null>(null)
  readonly #core: FilesCore
  #workspaceId: string
  #closed = false

  constructor(core: FilesCore, workspaceId: string) {
    this.#core = core
    this.#workspaceId = workspaceId
  }

  async start(): Promise<void> {
    await this.open('')
  }

  dispose(): void {
    this.#closed = true
  }

  setWorkspace(workspaceId: string): void {
    if (this.#workspaceId === workspaceId) return
    this.#workspaceId = workspaceId
    void this.open('')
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
