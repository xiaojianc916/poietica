import {
  bytesToBase64,
  collectDraftAttachmentIds,
  type DraftAttachmentView,
  dropMissingDraftAttachments,
  fileUriToPath,
  hydrateDraftAttachmentPreviews,
  MAX_DRAFT_ATTACHMENT_BYTES,
  parseDraftAttachments,
  previewSrcOfBytes,
  serializeDraftAttachments,
} from '@poietica/feature-attachments/ui'
import type { ComposerPastedFile } from '@poietica/feature-composer/ui'
import { errorMessageOf } from '@poietica/foundation'
import { Picker, type Signal, signal } from 'nsh'
import { logger } from './host/log'

export const HOME_ATTACHMENT_KEY = '@home'

export type DraftNoticeTone = 'success' | 'error' | 'warning' | 'info'

export interface DraftStoreHost {
  request<T>(method: string, params?: unknown): Promise<T>
  readAttachmentBytes(sha256: string): Promise<Uint8Array>
  activeThreadId(): string | null
  notify(text: string, tone?: DraftNoticeTone): void
}

export class DraftStore {
  readonly homeDraft = (): string => this.#homeDraft()
  readonly revision = (): number => this.#revision()
  readonly draftAttachments = (): ReadonlyMap<string, readonly DraftAttachmentView[]> => this.#draftAttachments()
  readonly #homeDraft = signal('')
  readonly #revision = signal(0)
  readonly #draftAttachments = signal<ReadonlyMap<string, readonly DraftAttachmentView[]>>(new Map())
  readonly #drafts: Signal<ReadonlyMap<string, string>> = signal<ReadonlyMap<string, string>>(new Map())
  readonly #host: DraftStoreHost
  #refChain: Promise<void> = Promise.resolve()
  #refsQueued = false

  constructor(host: DraftStoreHost) {
    this.#host = host
  }

  async refreshDrafts(): Promise<void> {
    try {
      const result = await this.#host.request<{ value: unknown }>('uiState.get', { key: 'conversation.drafts' })
      const value = result.value
      if (value === null || typeof value !== 'object') return
      const drafts = new Map<string, string>()
      for (const [threadId, text] of Object.entries(value)) {
        if (typeof text === 'string' && text !== '') drafts.set(threadId, text)
      }
      this.#drafts.set(drafts)
    } catch (error) {
      logger.warn('draft restore failed', { error: errorMessageOf(error) })
    }
  }

  async refreshDraftAttachments(): Promise<void> {
    try {
      const result = await this.#host.request<{ value: unknown }>('uiState.get', {
        key: 'conversation.draftAttachments',
      })
      this.#draftAttachments.set(parseDraftAttachments(result.value))
      this.#scheduleRefs()
      const restored = this.draftAttachments()
      const hydrated = await hydrateDraftAttachmentPreviews(restored, (attachment) =>
        this.attachmentPreviewOf(attachment),
      )
      if (this.draftAttachments() === restored && hydrated !== restored) this.#draftAttachments.set(hydrated)
    } catch (error) {
      logger.warn('draft attachments restore failed', { error: errorMessageOf(error) })
    }
  }

  draft = (): string => {
    const id = this.#host.activeThreadId()
    return id === null ? '' : (this.#drafts().get(id) ?? '')
  }

  setDraft = (text: string): void => {
    const id = this.#host.activeThreadId()
    if (id === null) return
    const current = this.#drafts()
    if ((current.get(id) ?? '') === text) return
    const next = new Map(current)
    if (text === '') next.delete(id)
    else next.set(id, text)
    this.#drafts.set(next)
    void this.#host
      .request('uiState.set', { key: 'conversation.drafts', value: Object.fromEntries(next) })
      .catch((error: unknown) => logger.warn('draft save failed', { error: errorMessageOf(error) }))
  }

  setHomeDraft = (text: string): void => {
    this.#homeDraft.set(text)
  }

  bumpRevision = (): void => {
    this.#revision.update((value) => value + 1)
  }

  restoreDraft = (threadId: string, text: string): void => {
    if (text.trim() === '') return
    const drafts = this.#drafts()
    if ((drafts.get(threadId) ?? '').trim() !== '') return
    const next = new Map(drafts).set(threadId, text)
    this.#drafts.set(next)
    void this.#host
      .request('uiState.set', { key: 'conversation.drafts', value: Object.fromEntries(next) })
      .catch((error: unknown) => logger.warn('draft restore failed', { error: errorMessageOf(error) }))
    if (this.#host.activeThreadId() === threadId) this.#revision.update((value) => value + 1)
  }

  insertDraft = (threadId: string, text: string): void => {
    const incoming = text.trim()
    if (incoming === '') return
    const current = threadId === this.#host.activeThreadId() ? this.draft() : (this.#drafts().get(threadId) ?? '')
    const next = current.trim().length === 0 ? incoming : `${current}\n\n${incoming}`
    if (threadId === this.#host.activeThreadId()) this.setDraft(next)
    else {
      const drafts = this.#drafts()
      if ((drafts.get(threadId) ?? '') === next) return
      const updated = new Map(drafts).set(threadId, next)
      this.#drafts.set(updated)
      void this.#host
        .request('uiState.set', { key: 'conversation.drafts', value: Object.fromEntries(updated) })
        .catch((error: unknown) => logger.warn('draft save failed', { error: errorMessageOf(error) }))
      return
    }
    this.#revision.update((value) => value + 1)
  }

  seedDraft(threadId: string, text: string): void {
    this.#drafts.update((held) => new Map(held).set(threadId, text))
  }

  forget(threadId: string): void {
    const drafts = this.#drafts()
    if (drafts.has(threadId)) {
      const next = new Map(drafts)
      next.delete(threadId)
      this.#drafts.set(next)
      void this.#host
        .request('uiState.set', { key: 'conversation.drafts', value: Object.fromEntries(next) })
        .catch((error: unknown) => logger.warn('draft delete failed', { error: errorMessageOf(error) }))
    }
    const attachments = this.draftAttachments()
    if (attachments.has(threadId)) {
      const next = new Map(attachments)
      next.delete(threadId)
      this.#draftAttachments.set(next)
      this.#persistAttachments(next)
      this.#scheduleRefs()
    }
  }

  attachmentsFor = (key: string): readonly DraftAttachmentView[] => this.draftAttachments().get(key) ?? []

  homeAttachments = (): readonly DraftAttachmentView[] => this.attachmentsFor(HOME_ATTACHMENT_KEY)

  activeAttachments = (): readonly DraftAttachmentView[] => {
    const id = this.#host.activeThreadId()
    return id === null ? [] : this.attachmentsFor(id)
  }

  setAttachments = (key: string, attachments: readonly DraftAttachmentView[]): void => {
    const current = this.draftAttachments()
    if ((current.get(key)?.length ?? 0) === 0 && attachments.length === 0) return
    const next = new Map(current)
    if (attachments.length === 0) next.delete(key)
    else next.set(key, attachments)
    this.#draftAttachments.set(next)
    this.#persistAttachments(next)
    this.#scheduleRefs()
  }

  #persistAttachments(drafts: ReadonlyMap<string, readonly DraftAttachmentView[]>): void {
    void this.#host
      .request('uiState.set', { key: 'conversation.draftAttachments', value: serializeDraftAttachments(drafts) })
      .catch((error: unknown) => logger.warn('draft attachments save failed', { error: errorMessageOf(error) }))
  }

  attachmentPreviewOf = async (attachment: {
    readonly kind: 'image' | 'file'
    readonly mime: string
    readonly sha256?: string
  }): Promise<string | undefined> => {
    const sha = attachment.sha256
    if (attachment.kind !== 'image' || sha === undefined || sha.length < 2) return undefined
    try {
      const bytes = await this.#host.readAttachmentBytes(sha)
      return previewSrcOfBytes(bytes, attachment.mime)
    } catch (error) {
      logger.warn('attachment preview read failed', { sha256: sha, error: errorMessageOf(error) })
      return undefined
    }
  }

  #scheduleRefs(): void {
    if (this.#refsQueued) return
    this.#refsQueued = true
    this.#refChain = this.#refChain.then(async () => {
      this.#refsQueued = false
      const current = this.draftAttachments()
      const ids = collectDraftAttachmentIds(current)
      try {
        const result = await this.#host.request<{ readonly missing: readonly string[] }>('attachments.setOwnerRefs', {
          ownerKey: 'ui:conversation.drafts',
          attachmentIds: ids,
        })
        if (result.missing.length === 0) return
        const rows = [...current].map(([key, attachments]) => ({ key, attachments }))
        const pruned = dropMissingDraftAttachments(rows, result.missing)
        const removed = ids.length - collectDraftAttachmentIds(pruned).length
        if (removed === 0) return
        this.#draftAttachments.set(pruned)
        this.#persistAttachments(pruned)
        this.#host.notify(`草稿中有 ${String(removed)} 个附件已不存在，已移除`)
        this.#scheduleRefs()
      } catch (error) {
        logger.warn('draft attachment refs sync failed', { error: errorMessageOf(error) })
      }
    })
  }

  async importEntries(
    key: string,
    entries: readonly { readonly name: string; readonly mime: string; readonly bytes: Uint8Array }[],
  ): Promise<void> {
    const added: DraftAttachmentView[] = []
    for (const entry of entries) {
      try {
        const base64 = bytesToBase64(entry.bytes)
        const attachment = await this.#host.request<DraftAttachmentView>('attachments.importData', {
          name: entry.name,
          mime: entry.mime === '' ? 'application/octet-stream' : entry.mime,
          base64,
        })
        const previewData = attachment.kind === 'image' ? previewSrcOfBytes(entry.bytes, attachment.mime) : undefined
        added.push(previewData === undefined ? attachment : { ...attachment, previewData })
      } catch (error) {
        this.#host.notify(`添加附件失败：${errorMessageOf(error)}`, 'error')
      }
    }
    if (added.length > 0) this.setAttachments(key, [...this.attachmentsFor(key), ...added])
  }

  async addAttachments(key: string): Promise<void> {
    let picked: Awaited<ReturnType<typeof Picker.pickFiles>>
    try {
      picked = await Picker.pickFiles({ multiple: true, maxSize: MAX_DRAFT_ATTACHMENT_BYTES })
    } catch (error) {
      this.#host.notify(`选择附件失败：${errorMessageOf(error)}`, 'error')
      return
    }
    const entries: { readonly name: string; readonly mime: string; readonly bytes: Uint8Array }[] = []
    for (const pickedFile of picked) {
      if (pickedFile.status !== 'read' || pickedFile.file === null) {
        this.#host.notify(`${pickedFile.name} 超过 50 MB，未添加`, 'error')
        continue
      }
      entries.push({
        name: pickedFile.name,
        mime: pickedFile.type,
        bytes: new Uint8Array(await pickedFile.file.arrayBuffer()),
      })
    }
    await this.importEntries(key, entries)
  }

  async addPastedAttachments(
    key: string,
    files: readonly ComposerPastedFile[],
    tooLarge: readonly string[],
  ): Promise<void> {
    for (const name of tooLarge) this.#host.notify(`${name} 超过 50 MB，未添加`, 'error')
    await this.importEntries(
      key,
      files.map((file) => ({ name: file.name, mime: file.mime, bytes: file.data })),
    )
  }

  addHomePastedAttachments = async (
    files: readonly ComposerPastedFile[],
    tooLarge: readonly string[],
  ): Promise<void> => {
    await this.addPastedAttachments(HOME_ATTACHMENT_KEY, files, tooLarge)
  }

  addActivePastedAttachments = async (
    files: readonly ComposerPastedFile[],
    tooLarge: readonly string[],
  ): Promise<void> => {
    const id = this.#host.activeThreadId()
    if (id !== null) await this.addPastedAttachments(id, files, tooLarge)
  }

  async addDroppedAttachments(key: string, uris: readonly string[]): Promise<void> {
    const paths = uris.map(fileUriToPath).filter((path): path is string => path !== null)
    if (paths.length === 0) return
    try {
      const result = await this.#host.request<{ readonly attachments: readonly DraftAttachmentView[] }>(
        'attachments.importPaths',
        { paths },
      )
      if (result.attachments.length > 0) {
        const hydrated = await hydrateDraftAttachmentPreviews(new Map([[key, result.attachments]]), (attachment) =>
          this.attachmentPreviewOf(attachment),
        )
        this.setAttachments(key, [...this.attachmentsFor(key), ...(hydrated.get(key) ?? result.attachments)])
      }
    } catch (error) {
      this.#host.notify(`添加文件失败：${errorMessageOf(error)}`, 'error')
    }
  }

  addHomeDroppedAttachments = async (uris: readonly string[]): Promise<void> => {
    await this.addDroppedAttachments(HOME_ATTACHMENT_KEY, uris)
  }

  addActiveDroppedAttachments = async (uris: readonly string[]): Promise<void> => {
    const id = this.#host.activeThreadId()
    if (id !== null) await this.addDroppedAttachments(id, uris)
  }

  removeAttachment = (key: string, attachmentId: string): void => {
    this.setAttachments(
      key,
      this.attachmentsFor(key).filter((attachment) => attachment.id !== attachmentId),
    )
  }

  addHomeAttachments = async (): Promise<void> => this.addAttachments(HOME_ATTACHMENT_KEY)

  addActiveAttachments = async (): Promise<void> => {
    const id = this.#host.activeThreadId()
    if (id !== null) await this.addAttachments(id)
  }
}
