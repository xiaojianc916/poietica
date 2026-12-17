import { openUrl, signal } from 'nsh'
import {
  checkForPackage,
  checkForUpdate,
  downloadPackage,
  downloadUpdate,
  installAndRestart,
  restartToPackage,
  shellInfo,
} from 'nsh/updater'
import { logger } from './host/log'

export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'disabled' | 'error'
export type UpdateKind = 'package' | 'app'

export interface UpdateState {
  readonly phase: UpdatePhase
  readonly kind: UpdateKind | null
  readonly version: string | null
  readonly progress: number | null
  readonly error: string | null
  readonly latest: boolean
  readonly url: string | null
  readonly canInstall: boolean
}

const INITIAL: UpdateState = {
  phase: 'idle',
  kind: null,
  version: null,
  progress: null,
  error: null,
  latest: false,
  url: null,
  canInstall: true,
}

export class UpdateController {
  readonly state = signal<UpdateState>(INITIAL)
  #announced = false
  #autoCheckScheduled = false
  #autoCheckTimer: ReturnType<typeof setTimeout> | null = null

  phase = (): UpdatePhase => this.state().phase

  async check(manual: boolean): Promise<void> {
    const current = this.state()
    if (current.phase === 'checking' || current.phase === 'downloading' || current.phase === 'ready') return
    this.state.set({ ...current, phase: 'checking', error: null, latest: false })
    try {
      /* OTA 优先：TSX 变更以签名包下发，无需新应用构建。 */
      const foundPackage = await checkForPackage({ locale: 'zh-CN' })
      if (foundPackage !== null) {
        this.state.set({
          ...INITIAL,
          phase: 'available',
          kind: 'package',
          version: foundPackage.version,
        })
        return
      }
      const found = await checkForUpdate({ locale: 'zh-CN' })
      if (found === null) {
        if (shellInfo().version === null) {
          this.state.set({ ...INITIAL, phase: 'disabled' })
          return
        }
        this.state.set({ ...INITIAL, phase: 'idle', latest: manual })
        this.#announced = false
        return
      }
      this.state.set({
        ...INITIAL,
        phase: 'available',
        kind: 'app',
        version: found.version,
        url: found.url,
        canInstall: found.canInstall,
      })
    } catch (error) {
      logger.warn('update check failed', { error: String(error) })
      this.state.set({ ...INITIAL, phase: 'error', error: '检查更新失败，请稍后重试' })
    }
  }

  async download(): Promise<void> {
    const current = this.state()
    if (current.phase !== 'available') return
    if (current.kind === 'app' && !current.canInstall) {
      await this.openDownload()
      return
    }
    this.state.set({ ...current, phase: 'downloading', progress: 0 })
    try {
      const onProgress = ({ received, total }: { readonly received: number; readonly total?: number | null }) => {
        const ratio = total === null || total === undefined || total === 0 ? null : received / total
        this.state.set({ ...this.state(), progress: ratio })
      }
      if (current.kind === 'package') await downloadPackage(onProgress)
      else await downloadUpdate(onProgress)
      this.state.set({ ...this.state(), phase: 'ready', progress: 1 })
    } catch (error) {
      logger.warn('update download failed', { error: String(error) })
      this.state.set({ ...this.state(), phase: 'error', progress: null, error: '下载更新失败，请稍后重试' })
    }
  }

  async install(): Promise<void> {
    const current = this.state()
    if (current.phase !== 'ready') return
    logger.info('installing update', { version: current.version, kind: current.kind })
    try {
      if (current.kind === 'package') await restartToPackage()
      else await installAndRestart()
    } catch (error) {
      logger.warn('update install failed', { error: String(error) })
      this.state.set({ ...this.state(), phase: 'error', error: '安装更新失败，请稍后重试' })
    }
  }

  async openDownload(): Promise<void> {
    const current = this.state()
    if (current.kind !== 'app' || current.url === null) return
    try {
      const result = await openUrl(current.url)
      if (!result.opened) logger.warn('update download page was not opened', { url: current.url })
    } catch (error) {
      logger.warn('update download page open failed', { error: String(error) })
    }
  }

  clearLatest(): void {
    this.#announced = true
    this.state.set({ ...this.state(), latest: false })
  }

  latestPending = (): boolean => this.state().latest && !this.#announced

  async autoCheckIfIdle(allowed: boolean): Promise<void> {
    if (!allowed) return
    if (this.state().phase !== 'idle') return
    await this.check(false)
  }

  scheduleAutoCheck(allowed: boolean): void {
    if (!allowed || this.#autoCheckScheduled) return
    this.#autoCheckScheduled = true
    this.#autoCheckTimer = setTimeout(() => {
      this.#autoCheckTimer = null
      void this.autoCheckIfIdle(true)
    }, 10_000)
  }

  dispose(): void {
    if (this.#autoCheckTimer === null) return
    clearTimeout(this.#autoCheckTimer)
    this.#autoCheckTimer = null
  }

  async checkOrInstall(): Promise<void> {
    if (this.state().phase === 'ready') {
      await this.install()
      return
    }
    await this.check(true)
  }
}
