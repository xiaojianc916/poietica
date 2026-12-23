import { pathTreeItems, pathTreeRows } from '@poietica/design-system'
import { signal, untracked } from 'nsh'
import type { TreeItem } from 'nsh/base'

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

export interface TurnDiffView {
  readonly turn: number
  readonly path: string
  readonly before: string | null
  readonly after: string | null
  readonly binary: boolean
}

export interface FileTabView {
  readonly id: string
  readonly path: string
  readonly diff: TurnDiffView | null
}

export type TreeSearchState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'searching' }
  | { readonly phase: 'ready'; readonly hits: readonly string[]; readonly truncated: boolean }
  | { readonly phase: 'failed' }

export interface TreeDirView {
  readonly phase: 'loading' | 'ready' | 'failed'
  readonly entries: readonly FileEntryView[]
  readonly truncated: boolean
}

interface TreeCache {
  readonly dirs: ReadonlyMap<string, TreeDirView>
  readonly query: string
  readonly search: TreeSearchState
  readonly items: TreeItem[]
  readonly folders: ReadonlySet<string>
  readonly dimmed: ReadonlySet<string>
}

const SEARCH_DEBOUNCE_MS = 150

export class FilesSession {
  readonly path = signal('')
  readonly entries = signal<readonly FileEntryView[]>([])
  readonly truncated = signal(false)
  readonly file = signal<FileTextView | null>(null)
  readonly turnDiff = signal<TurnDiffView | null>(null)
  readonly binary = signal(false)
  readonly image = signal(false)
  readonly imageData = signal<string | null>(null)
  readonly fileSize = signal(0)
  readonly error = signal<string | null>(null)
  readonly dirs = signal<ReadonlyMap<string, TreeDirView>>(new Map())
  readonly expanded = signal<string[]>([])
  readonly query = signal('')
  readonly search = signal<TreeSearchState>({ phase: 'idle' })
  readonly revealTarget = signal<string | null>(null)
  readonly tabs = signal<readonly FileTabView[]>([])
  readonly activeTabId = signal<string | null>(null)
  readonly #collapsedHits = signal<ReadonlySet<string>>(new Set())
  readonly #core: FilesCore
  readonly #unsubscribes: (() => void)[] = []
  readonly #loading = new Set<string>()
  readonly #dirSeq = new Map<string, number>()
  #workspaceId: string
  #closed = false
  #epoch = 0
  #searchTimer: ReturnType<typeof setTimeout> | undefined
  #searchSerial = 0
  #tabSerial = 0
  #treeCache: TreeCache | null = null

  constructor(core: FilesCore, workspaceId: string) {
    this.#core = core
    this.#workspaceId = workspaceId
    if (core.on !== undefined)
      this.#unsubscribes.push(core.on('files.changed', (params) => this.onFilesChanged(params)))
  }

  async start(): Promise<void> {
    await Promise.resolve()
    if (this.#closed) return
    await this.open('')
  }

  async loadDir(path: string, force = false): Promise<void> {
    if (this.#closed) return
    const epoch = this.#epoch
    const held = untracked(() => this.dirs().get(path))
    if (!force && held !== undefined && held.phase !== 'failed') return
    if (!force && this.#loading.has(path)) return
    this.#loading.add(path)
    const seq = (this.#dirSeq.get(path) ?? 0) + 1
    this.#dirSeq.set(path, seq)
    if (held === undefined) {
      untracked(() => this.#setDir(path, { phase: 'loading', entries: [], truncated: false }))
    }
    try {
      const result = await this.#core.request<{
        path: string
        entries: readonly FileEntryView[]
        truncated: boolean
      }>('files.list', { workspaceId: this.#workspaceId, path })
      if (this.#staleDir(path, seq) || epoch !== this.#epoch) return
      this.#setDir(path, { phase: 'ready', entries: result.entries, truncated: result.truncated })
      this.error.set(null)
    } catch (error) {
      if (this.#staleDir(path, seq) || epoch !== this.#epoch) return
      this.#applyDirFailure(path, error)
    } finally {
      if (this.#dirSeq.get(path) === seq) this.#loading.delete(path)
    }
  }

  #staleDir(path: string, seq: number): boolean {
    return this.#closed || this.#dirSeq.get(path) !== seq
  }

  #setDir(path: string, value: TreeDirView): void {
    const next = new Map(this.dirs())
    next.set(path, value)
    this.dirs.set(next)
  }

  #applyDirFailure(path: string, error: unknown): void {
    if (path === '') {
      this.#setDir(path, { phase: 'failed', entries: [], truncated: false })
    } else {
      const next = new Map(this.dirs())
      next.delete(path)
      this.dirs.set(next)
      this.expanded.update((ids) => ids.filter((id) => id !== path))
    }
    this.error.set(messageOf(error))
  }

  setTreeExpanded(ids: string[]): void {
    if (this.query().trim() !== '') {
      const state = this.search()
      const paths = state.phase === 'ready' ? state.hits : []
      const all = pathTreeRows(paths, new Set())
        .filter((row) => row.kind === 'folder')
        .map((row) => row.key)
      this.#collapsedHits.set(new Set(all.filter((key) => !ids.includes(key))))
      return
    }
    this.expanded.set(ids)
    for (const id of ids) void this.loadDir(id)
  }

  expandedIds(): string[] {
    if (this.query().trim() !== '') {
      const state = this.search()
      if (state.phase !== 'ready') return []
      const all = pathTreeRows(state.hits, new Set())
        .filter((row) => row.kind === 'folder')
        .map((row) => row.key)
      const collapsed = this.#collapsedHits()
      return all.filter((key) => !collapsed.has(key))
    }
    return this.expanded()
  }

  #treeView(): TreeCache {
    const dirs = this.dirs()
    const query = this.query()
    const search = this.search()
    const held = this.#treeCache
    if (held !== null && held.dirs === dirs && held.query === query && held.search === search) return held
    const dimmed = collectDimmed(dirs)
    const tree = query.trim() !== '' ? queryTree(search) : dirTree(dirs)
    const next = { dirs, query, search, items: tree.items, folders: tree.folders, dimmed }
    this.#treeCache = next
    return next
  }

  treeItems(): TreeItem[] {
    return this.#treeView().items
  }

  isDimmed(id: string): boolean {
    return this.#treeView().dimmed.has(id)
  }

  isTreeFolder(id: string): boolean {
    return this.#treeView().folders.has(id)
  }

  rootPhase(): TreeDirView['phase'] | 'idle' {
    return this.dirs().get('')?.phase ?? 'idle'
  }

  anyTruncated(): boolean {
    for (const dir of this.dirs().values()) {
      if (dir.phase === 'ready' && dir.truncated) return true
    }
    return false
  }

  searchState(): TreeSearchState {
    return this.search()
  }

  setQuery(value: string): void {
    this.query.set(value)
    this.#collapsedHits.set(new Set())
    this.#scheduleSearch()
  }

  clearQuery(): void {
    this.query.set('')
    this.#collapsedHits.set(new Set())
    this.#scheduleSearch()
  }

  collapseAll(): void {
    this.expanded.set([])
    this.#collapsedHits.set(new Set())
  }

  revealed(path: string): void {
    if (this.revealTarget() === path) this.revealTarget.set(null)
  }

  async reveal(path: string, open = false): Promise<void> {
    if (this.#closed || path === '') return
    if (this.query() !== '') this.clearQuery()
    const needed = open ? [...ancestorsOf(path), path] : ancestorsOf(path)
    await Promise.all(
      needed
        .filter((dir) => {
          const state = this.dirs().get(dir)
          return state === undefined || state.phase !== 'ready'
        })
        .map((dir) => this.loadDir(dir)),
    )
    if (this.#closed) return
    this.expanded.set([...new Set([...this.expanded(), ...needed])])
    this.revealTarget.set(path)
  }

  async reload(): Promise<void> {
    const dirs = [...this.dirs().keys()]
    await Promise.all(dirs.map((dir) => this.loadDir(dir, true)))
    if (this.query().trim() !== '') this.#scheduleSearch()
  }

  entriesOf(path: string): readonly FileEntryView[] {
    return this.dirs().get(path)?.entries ?? []
  }

  dispose(): void {
    this.#closed = true
    clearTimeout(this.#searchTimer)
    this.#searchSerial += 1
    this.#treeCache = null
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
  }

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
    const opened = this.activeTab()
    if (opened !== null && opened.diff === null && affected(opened.path)) void this.#loadActiveFile(opened.path)
    const current = this.path()
    if (affected(current)) void this.refreshCurrent()
    const stale =
      paths === null || paths === undefined
        ? [...this.dirs().keys()].filter((dir) => dir !== current)
        : [...new Set(paths.flatMap((path) => [parentDirectory(path), path]))].filter(
            (dir) => dir !== current && this.dirs().has(dir),
          )
    for (const dir of stale) void this.loadDir(dir, true)
    if (this.query().trim() !== '') this.#scheduleSearch()
  }

  async refreshCurrent(): Promise<void> {
    const path = this.path()
    const epoch = this.#epoch
    try {
      const result = await this.#core.request<{
        path: string
        entries: readonly FileEntryView[]
        truncated: boolean
      }>('files.list', { workspaceId: this.#workspaceId, path })
      if (this.#closed || epoch !== this.#epoch || path !== this.path()) return
      this.entries.set(result.entries)
      this.truncated.set(result.truncated)
      if (this.dirs().has(path)) {
        this.#setDir(path, { phase: 'ready', entries: result.entries, truncated: result.truncated })
      }
      this.error.set(null)
    } catch (error) {
      if (!this.#closed && epoch === this.#epoch) this.error.set(messageOf(error))
    }
  }

  setWorkspace(workspaceId: string): void {
    if (this.#workspaceId === workspaceId) return
    this.#workspaceId = workspaceId
    this.#epoch += 1
    this.#loading.clear()
    this.#dirSeq.clear()
    clearTimeout(this.#searchTimer)
    this.#searchSerial += 1
    this.path.set('')
    this.entries.set([])
    this.truncated.set(false)
    this.file.set(null)
    this.turnDiff.set(null)
    this.binary.set(false)
    this.image.set(false)
    this.error.set(null)
    this.dirs.set(new Map())
    this.expanded.set([])
    this.query.set('')
    this.search.set({ phase: 'idle' })
    this.#collapsedHits.set(new Set())
    this.revealTarget.set(null)
    this.tabs.set([])
    this.activeTabId.set(null)
    this.#treeCache = null
    void this.open('')
  }

  activeTab(): FileTabView | null {
    const id = this.activeTabId()
    return id === null ? null : (this.tabs().find((tab) => tab.id === id) ?? null)
  }

  selectTab(id: string): void {
    if (this.activeTabId() === id) return
    const tab = this.tabs().find((held) => held.id === id)
    if (tab === undefined) return
    this.activeTabId.set(id)
    if (tab.diff !== null) {
      this.turnDiff.set(tab.diff)
      this.file.set(null)
      this.binary.set(false)
      this.image.set(false)
      return
    }
    this.turnDiff.set(null)
    this.file.set(null)
    this.binary.set(false)
    this.image.set(false)
    void this.#loadActiveFile(tab.path)
  }

  closeTab(id: string): number {
    const held = this.tabs()
    if (!held.some((tab) => tab.id === id)) return held.length
    const remaining = held.filter((tab) => tab.id !== id)
    this.tabs.set(remaining)
    if (this.activeTabId() !== id) return remaining.length
    const next = remaining.at(-1) ?? null
    this.activeTabId.set(next?.id ?? null)
    if (next === null) {
      this.file.set(null)
      this.turnDiff.set(null)
      this.binary.set(false)
      this.image.set(false)
      this.fileSize.set(0)
    } else if (next.diff !== null) {
      this.turnDiff.set(next.diff)
      this.file.set(null)
      this.binary.set(false)
      this.image.set(false)
    } else {
      this.turnDiff.set(null)
      this.file.set(null)
      this.binary.set(false)
      this.image.set(false)
      void this.#loadActiveFile(next.path)
    }
    return remaining.length
  }

  openTurnDiff(diff: TurnDiffView): void {
    const existing = this.tabs().find(
      (tab) => tab.diff !== null && tab.path === diff.path && tab.diff.turn === diff.turn,
    )
    let id = existing?.id
    if (id === undefined) {
      this.#tabSerial += 1
      id = `file-${String(this.#tabSerial)}`
    }
    if (existing === undefined) {
      this.tabs.update((held) => [...held, { id, path: diff.path, diff }])
    } else {
      this.tabs.update((held) => held.map((tab) => (tab.id === id ? { ...tab, diff } : tab)))
    }
    this.activeTabId.set(id)
    this.turnDiff.set(diff)
    this.file.set(null)
    this.binary.set(false)
    this.image.set(false)
    this.error.set(null)
  }

  setTurnDiff(diff: TurnDiffView | null): void {
    if (diff === null) {
      this.turnDiff.set(null)
      return
    }
    this.openTurnDiff(diff)
  }

  async open(path: string): Promise<void> {
    const epoch = this.#epoch
    this.file.set(null)
    this.binary.set(false)
    this.image.set(false)
    try {
      const result = await this.#core.request<{
        path: string
        entries: readonly FileEntryView[]
        truncated: boolean
      }>('files.list', { workspaceId: this.#workspaceId, path })
      if (this.#closed || epoch !== this.#epoch) return
      this.path.set(result.path)
      this.entries.set(result.entries)
      this.truncated.set(result.truncated)
      this.#setDir(path, { phase: 'ready', entries: result.entries, truncated: result.truncated })
      this.error.set(null)
    } catch (error) {
      if (this.#closed || epoch !== this.#epoch) return
      this.#applyDirFailure(path, error)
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
    const existing = this.tabs().find((tab) => tab.diff === null && tab.path === path)
    let id = existing?.id
    if (id === undefined) {
      this.#tabSerial += 1
      id = `file-${String(this.#tabSerial)}`
      const tab: FileTabView = { id, path, diff: null }
      this.tabs.update((held) => [...held, tab])
    }
    this.activeTabId.set(id)
    this.turnDiff.set(null)
    if (this.file()?.path !== path) {
      this.file.set(null)
      this.binary.set(false)
      this.image.set(false)
    }
    await this.#loadActiveFile(path)
  }

  async #loadActiveFile(path: string): Promise<void> {
    if (this.#closed) return
    const epoch = this.#epoch
    this.error.set(null)
    try {
      const result = await this.#core.request<
        | { kind: 'text'; path: string; text: string; truncated: boolean; size: number }
        | { kind: 'image'; path: string; size: number; mime: string; dataUrl: string | null }
        | { kind: 'binary'; path: string; size: number }
      >('files.read', { workspaceId: this.#workspaceId, path })
      if (this.#closed || epoch !== this.#epoch) return
      const active = this.activeTab()
      if (active === null || active.path !== path || active.diff !== null) return
      this.binary.set(result.kind === 'binary')
      this.image.set(result.kind === 'image')
      this.imageData.set(result.kind === 'image' ? result.dataUrl : null)
      this.fileSize.set(result.size)
      this.file.set(
        result.kind === 'text'
          ? { path: result.path, text: result.text, truncated: result.truncated, size: result.size }
          : null,
      )
      this.error.set(null)
    } catch (error) {
      if (this.#closed || epoch !== this.#epoch) return
      this.error.set(messageOf(error))
    }
  }

  async up(): Promise<void> {
    const current = this.path()
    if (current === '') return
    const cut = Math.max(current.lastIndexOf('/'), current.lastIndexOf('\\'))
    await this.open(cut <= 0 ? '' : current.slice(0, cut))
  }

  #scheduleSearch(): void {
    const query = this.query()
    clearTimeout(this.#searchTimer)
    this.#searchSerial += 1
    if (query.trim() === '') {
      this.search.set({ phase: 'idle' })
      return
    }
    if (this.search().phase !== 'ready') this.search.set({ phase: 'searching' })
    const serial = this.#searchSerial
    const epoch = this.#epoch
    this.#searchTimer = setTimeout(() => {
      void this.#runSearch(query, serial, epoch)
    }, SEARCH_DEBOUNCE_MS)
  }

  async #runSearch(query: string, serial: number, epoch: number): Promise<void> {
    try {
      const result = await this.#core.request<{
        readonly hits: readonly { readonly path: string }[]
        readonly truncated: boolean
      }>('files.search', { workspaceId: this.#workspaceId, query })
      if (this.#closed || epoch !== this.#epoch || serial !== this.#searchSerial) return
      this.search.set({ phase: 'ready', hits: result.hits.map((hit) => hit.path), truncated: result.truncated })
    } catch (error) {
      if (this.#closed || epoch !== this.#epoch || serial !== this.#searchSerial) return
      this.error.set(messageOf(error))
      this.search.set({ phase: 'failed' })
    }
  }
}

function collectDimmed(dirs: ReadonlyMap<string, TreeDirView>): ReadonlySet<string> {
  const dimmed = new Set<string>()
  for (const dir of dirs.values()) {
    for (const entry of dir.entries) {
      if (entry.ignored) dimmed.add(entry.path)
    }
  }
  return dimmed
}

function queryTree(search: TreeSearchState): { readonly items: TreeItem[]; readonly folders: ReadonlySet<string> } {
  const items = search.phase === 'ready' ? pathTreeItems(search.hits) : []
  const folders = new Set<string>()
  const stack = [...items]
  while (stack.length > 0) {
    const item = stack.pop()
    if (item === undefined) continue
    if (item.children !== undefined || item.expandable === true) folders.add(item.id)
    for (const child of item.children ?? []) stack.push(child)
  }
  return { items, folders }
}

function dirTree(dirs: ReadonlyMap<string, TreeDirView>): {
  readonly items: TreeItem[]
  readonly folders: ReadonlySet<string>
} {
  const folders = new Set<string>()
  const build = (path: string): TreeItem[] => {
    const state = dirs.get(path)
    if (state === undefined || state.phase !== 'ready') return []
    return state.entries.map((entry) => {
      if (entry.kind !== 'directory') return { id: entry.path, label: entry.name }
      folders.add(entry.path)
      return { id: entry.path, label: entry.name, children: build(entry.path), expandable: true }
    })
  }
  return { items: build(''), folders }
}

function ancestorsOf(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

function parentDirectory(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut < 0 ? '' : path.slice(0, cut)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
