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
import { UPDATE_INITIAL_STATE, type UpdatePhase, type UpdateState } from './update-model'

export type { UpdatePhase, UpdateState } from './update-model'

export interface UpdateReporter {
  readonly error: (message: string) => void
}

const AUTO_CHECK_DELAY_MS = 10_000
const MESSAGES = {
  checkFailed: '检查更新失败，请稍后重试',
  downloadFailed: '下载更新失败，请稍后重试',
  installFailed: '安装更新失败，请稍后重试',
  unsupported: '当前运行方式不支持应用内更新',
} as const

export class UpdateController {
  readonly state = signal<UpdateState>(UPDATE_INITIAL_STATE)
  readonly #report: UpdateReporter
  #autoCheckWanted = false
  #autoCheckScheduled = false
  #autoCheckTimer: ReturnType<typeof setTimeout> | null = null
  #checked = false
  #installing = false

  constructor(report: UpdateReporter) {
    this.#report = report
  }

  phase = (): UpdatePhase => this.state().phase

  async check(manual: boolean): Promise<void> {
    const current = this.state()
    if (current.phase === 'checking' || current.phase === 'downloading' || current.phase === 'ready') return
    this.#checked = true
    this.state.set({
      ...current,
      phase: 'checking',
      version: null,
      kind: null,
      url: null,
      progress: null,
      error: null,
      latest: false,
      dismissedVersion: manual ? null : current.dismissedVersion,
    })
    try {
      /* OTA 优先：TSX 变更以签名包下发，无需新应用构建。 */
      const foundPackage = await checkForPackage({ locale: 'zh-CN' })
      if (foundPackage !== null) {
        this.state.set({
          ...UPDATE_INITIAL_STATE,
          phase: 'available',
          kind: 'package',
          version: foundPackage.version,
        })
        return
      }
      const found = await checkForUpdate({ locale: 'zh-CN' })
      if (found === null) {
        if (shellInfo().version === null) {
          this.state.set({ ...UPDATE_INITIAL_STATE, phase: 'disabled' })
          if (manual) this.#report.error(MESSAGES.unsupported)
          return
        }
        this.state.set({ ...UPDATE_INITIAL_STATE, phase: 'idle', latest: manual })
        return
      }
      this.state.set({
        ...UPDATE_INITIAL_STATE,
        phase: 'available',
        kind: 'app',
        version: found.version,
        url: found.url,
        canInstall: found.canInstall,
      })
    } catch (error) {
      logger.warn('update check failed', { error: String(error), manual })
      this.state.set({ ...UPDATE_INITIAL_STATE, phase: 'error', error: MESSAGES.checkFailed })
      if (manual) this.#report.error(MESSAGES.checkFailed)
    }
  }

  async download(): Promise<void> {
    const current = this.state()
    if (current.phase !== 'available' || current.version === null) return
    if (current.kind === 'app' && !current.canInstall) {
      await this.openDownload()
      return
    }
    this.state.set({ ...current, phase: 'downloading', progress: 0, error: null })
    try {
      const onProgress = ({ received, total }: { readonly received: number; readonly total?: number | null }) => {
        if (this.state().phase !== 'downloading') return
        const ratio = total === null || total === undefined || total === 0 ? null : received / total
        this.state.set({ ...this.state(), progress: ratio })
      }
      if (current.kind === 'package') await downloadPackage(onProgress)
      else await downloadUpdate(onProgress)
      this.state.set({ ...this.state(), phase: 'ready', progress: 1, error: null })
    } catch (error) {
      logger.warn('update download failed', { error: String(error), kind: current.kind })
      this.state.set({ ...current, phase: 'available', progress: null, error: MESSAGES.downloadFailed })
      this.#report.error(MESSAGES.downloadFailed)
    }
  }

  async install(): Promise<void> {
    const current = this.state()
    if (current.phase !== 'ready' || this.#installing) return
    this.#installing = true
    logger.info('installing update', { version: current.version, kind: current.kind })
    try {
      if (current.kind === 'package') await restartToPackage()
      else await installAndRestart()
    } catch (error) {
      logger.warn('update install failed', { error: String(error), kind: current.kind })
      this.state.set({ ...this.state(), error: MESSAGES.installFailed })
      this.#report.error(MESSAGES.installFailed)
      this.#installing = false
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

  dismiss(version: string): void {
    const current = this.state()
    if (current.version !== version) return
    this.state.set({ ...current, dismissedVersion: version })
  }

  clearLatest(): void {
    const current = this.state()
    if (!current.latest) return
    this.state.set({ ...current, latest: false })
  }

  scheduleAutoCheck(allowed: boolean): void {
    this.#autoCheckWanted = allowed
    if (!allowed || this.#autoCheckScheduled) return
    this.#autoCheckScheduled = true
    this.#autoCheckTimer = setTimeout(() => {
      this.#autoCheckTimer = null
      this.#autoCheckScheduled = false
      void this.autoCheckIfIdle(this.#autoCheckWanted)
    }, AUTO_CHECK_DELAY_MS)
  }

  async autoCheckIfIdle(allowed: boolean): Promise<void> {
    if (!allowed || this.#checked) return
    if (this.state().phase !== 'idle') return
    this.#checked = true
    await this.check(false)
  }

  dispose(): void {
    if (this.#autoCheckTimer === null) return
    clearTimeout(this.#autoCheckTimer)
    this.#autoCheckTimer = null
  }
}
