import { signal } from 'nsh'
import { checkForUpdate, downloadUpdate, installAndRestart, shellInfo } from 'nsh/updater'
import { logger } from './host/log'

/*
 * 软件更新（nsh 自带 `nsh/updater`，不再走 Electron 的 electron-updater）。
 *
 * 状态机照 features/update/src/host/update-service.ts 的六个相位：idle / checking / available /
 * downloading / ready / error，外加 disabled（没有更新源、或在开发运行里）。判据与文案同源，
 * 界面（帮助菜单那一行 + 顶部横幅）只认这一个状态机。
 *
 * 「已是最新」不是相位：`idle` 分不出「没查过」与「查过没有新版本」，所以手动检查回话时另发
 * 一次 `latest` 标记，横幅报完自己走。
 *
 * 开发运行（`nsh run`）里 `checkForUpdate` 解析为 null：本控制器把那一档当 `disabled`，
 * 菜单那一行置灰 —— 与原版在未打包时的行为一致，不假装在检查。
 */

export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'disabled' | 'error'

export interface UpdateState {
  readonly phase: UpdatePhase
  readonly version: string | null
  /** 下载进度 0..1；不知道时为 null。 */
  readonly progress: number | null
  readonly error: string | null
  /** 手动检查刚回话「已是最新」的一次性标记，报完由横幅清掉。 */
  readonly latest: boolean
}

const INITIAL: UpdateState = {
  phase: 'idle',
  version: null,
  progress: null,
  error: null,
  latest: false,
}

export class UpdateController {
  readonly state = signal<UpdateState>(INITIAL)
  /** 手动检查的答复是否已被横幅播过（播过就不再重播同一条）。 */
  #announced = false
  /** 一次运行只在偏好允许时排一次自动检查；10 秒让首屏先画完（同原版 FIRST_CHECK_DELAY_MS）。 */
  #autoCheckScheduled = false
  #autoCheckTimer: ReturnType<typeof setTimeout> | null = null

  phase = (): UpdatePhase => this.state().phase

  /**
   * 检查新版本。
   *
   * `manual` 决定要不要回话：手动检查是人按下去的动作，两种结果都要报（没有新版本报一句
   * 「已是最新」，报完自己走）；自动检查遇到同样的相位保持安静，免得启动时就嚷。
   */
  async check(manual: boolean): Promise<void> {
    const current = this.state()
    if (current.phase === 'checking' || current.phase === 'downloading' || current.phase === 'ready') return
    this.state.set({ ...current, phase: 'checking', error: null, latest: false })
    try {
      const found = await checkForUpdate({ locale: 'zh-CN' })
      if (found === null) {
        /* null 有两种含义：已是最新，或这个环境不更新（开发运行、web）。`shellInfo().version`
         * 在开发运行里为 null —— 用它分开这两档，别把「没装更新源」说成「已是最新」。 */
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
        version: found.version,
      })
    } catch (error) {
      logger.warn('update check failed', { error: String(error) })
      this.state.set({ ...INITIAL, phase: 'error', error: '检查更新失败，请稍后重试' })
    }
  }

  /** 下载已发现的新版本（仅 available 相位可用）。进度走 `downloadUpdate` 的回调。 */
  async download(): Promise<void> {
    const current = this.state()
    if (current.phase !== 'available') return
    this.state.set({ ...current, phase: 'downloading', progress: 0 })
    try {
      await downloadUpdate(({ received, total }) => {
        const ratio = total === null || total === undefined || total === 0 ? null : received / total
        this.state.set({ ...this.state(), progress: ratio })
      })
      this.state.set({ ...this.state(), phase: 'ready', progress: 1 })
    } catch (error) {
      logger.warn('update download failed', { error: String(error) })
      this.state.set({ ...this.state(), phase: 'error', progress: null, error: '下载更新失败，请稍后重试' })
    }
  }

  /**
   * 安装并重启。有对话在跑时先问一句 —— 重启会掐断它们，这个代价必须由人确认。
   * 那一问在外壳里做（见 app.tsx）：确认之后才调到这里。
   */
  async install(): Promise<void> {
    const current = this.state()
    if (current.phase !== 'ready') return
    logger.info('installing update', { version: current.version })
    try {
      await installAndRestart()
    } catch (error) {
      logger.warn('update install failed', { error: String(error) })
      this.state.set({ ...this.state(), phase: 'error', error: '安装更新失败，请稍后重试' })
    }
  }

  /** 把「已是最新」那一句收掉（横幅播完自己走时叫一次）。 */
  clearLatest(): void {
    this.#announced = true
    this.state.set({ ...this.state(), latest: false })
  }

  /** 手动检查回话「已是最新」还没被播过。 */
  latestPending = (): boolean => this.state().latest && !this.#announced

  /** 启动时自动检查：偏好允许、且这次运行还没查过。 */
  async autoCheckIfIdle(allowed: boolean): Promise<void> {
    if (!allowed) return
    if (this.state().phase !== 'idle') return
    await this.check(false)
  }

  /** 偏好读回后由外壳调用：允许就排一次启动检查，之后开关来回拨不再重排。 */
  scheduleAutoCheck(allowed: boolean): void {
    if (!allowed || this.#autoCheckScheduled) return
    this.#autoCheckScheduled = true
    this.#autoCheckTimer = setTimeout(() => {
      this.#autoCheckTimer = null
      void this.autoCheckIfIdle(true)
    }, 10_000)
  }

  /** 应用退出时收掉还没到点的自动检查。 */
  dispose(): void {
    if (this.#autoCheckTimer === null) return
    clearTimeout(this.#autoCheckTimer)
    this.#autoCheckTimer = null
  }

  /**
   * 待重启那一档点下去就是安装（存档好的字节就在盘上，重新检查只会拿到同一个版本）。
   * 其余一律重新检查。
   */
  async checkOrInstall(): Promise<void> {
    if (this.state().phase === 'ready') {
      await this.install()
      return
    }
    await this.check(true)
  }
}
