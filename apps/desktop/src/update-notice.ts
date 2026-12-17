import type { UpdateState } from './update-controller'

export type UpdateBannerAction = 'download' | 'later' | 'install' | 'open'

export interface UpdateBannerNotice {
  readonly version: string
  readonly text: string
  readonly actions: readonly UpdateBannerAction[]
  readonly tone?: 'success'
  readonly progress?: number
  readonly spinning?: boolean
  readonly persistent?: boolean
}

export function updateBannerNotice(state: UpdateState, dismissed: string | null): UpdateBannerNotice | null {
  if (state.latest) return { version: '', text: '已是最新版本', actions: [], tone: 'success' }
  if (state.version === null) return null
  const version = state.version

  switch (state.phase) {
    case 'available':
      if (dismissed === version) return null
      return {
        version,
        text: `发现新版本 v${version}`,
        actions: state.kind === 'app' && !state.canInstall ? ['open', 'later'] : ['download', 'later'],
      }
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
