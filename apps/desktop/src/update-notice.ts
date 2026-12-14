import type { UpdateState } from './update-controller'

/*
 * 横幅这一刻该说的一句话。判据照 features/update/src/ui/update-notice.ts：
 * `latest`（不是相位，是手动检查刚回话「已是最新」的一次性标记）说完自己走；
 * `available` 发现新版本，**由人决定下不下**，所以有「下载」与「稍后」两个动作；
 * `downloading` 与 `ready` 不给「稍后」—— 前者已在跑，后者带着唯一的安装入口。
 */

export type UpdateBannerAction = 'download' | 'later' | 'install'

export interface UpdateBannerNotice {
  /** 版本号缺席时不画横幅；「已是最新」那一档给空串。 */
  readonly version: string
  readonly text: string
  readonly actions: readonly UpdateBannerAction[]
  readonly tone?: 'success'
  readonly progress?: number
  readonly spinning?: boolean
  /** 停在那儿**不自己走**：`downloading` 淡出等于把人晾在「不知道下到哪了」，`ready` 带着唯一的安装入口。 */
  readonly persistent?: boolean
}

export function updateBannerNotice(state: UpdateState, dismissed: string | null): UpdateBannerNotice | null {
  /* 「已是最新」是手动检查的答复，不是相位 —— 判据因此放在版本号检查**之前**。 */
  if (state.latest) return { version: '', text: '已是最新版本', actions: [], tone: 'success' }
  if (state.version === null) return null
  const version = state.version

  switch (state.phase) {
    case 'available':
      if (dismissed === version) return null
      return { version, text: `发现新版本 v${version}`, actions: ['download', 'later'] }
    case 'downloading': {
      const percent = state.progress === null ? null : Math.round(state.progress * 100)
      return {
        version,
        text: percent === null ? `正在下载 v${version}…` : `正在下载 v${version} · ${String(percent)}%`,
        actions: [],
        spinning: true,
        persistent: true,
        ...(state.progress === null ? {} : { progress: state.progress }),
      }
    }
    case 'ready':
      return { version, text: '新版本已下载', actions: ['install'], persistent: true }
    default:
      return null
  }
}
