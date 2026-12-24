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
  readonly dismissedVersion: string | null
}

export const UPDATE_INITIAL_STATE: UpdateState = {
  phase: 'idle',
  kind: null,
  version: null,
  progress: null,
  error: null,
  latest: false,
  url: null,
  canInstall: true,
  dismissedVersion: null,
}

export type UpdateBannerAction = 'download' | 'later' | 'install' | 'open'

export const UPDATE_ACTION_LABELS: Readonly<Record<UpdateBannerAction, string>> = {
  download: '下载',
  later: '稍后',
  install: '重启并安装',
  open: '打开下载页',
}

export interface UpdateBannerNotice {
  readonly version: string
  readonly text: string
  readonly actions: readonly UpdateBannerAction[]
  readonly tone?: 'success'
  readonly progress?: number
  readonly spinning?: boolean
  readonly persistent?: boolean
}

export function updateBannerNotice(state: UpdateState): UpdateBannerNotice | null {
  if (state.latest) return { version: '', text: '已是最新版本', actions: [], tone: 'success' }
  if (state.version === null) return null
  const version = state.version

  switch (state.phase) {
    case 'available':
      if (state.dismissedVersion === version) return null
      return {
        version,
        text: `发现新版本 v${version}`,
        actions: state.kind === 'app' && !state.canInstall ? ['open', 'later'] : ['download', 'later'],
        persistent: true,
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
