import { Banner } from '@poietica/design-system'
import { signal } from 'nsh'
import type { UpdateController } from './update-controller'
import { updateBannerNotice } from './update-notice'

const LABELS = { download: '下载', later: '稍后', install: '重启并安装', open: '打开下载页' } as const

export function UpdateBanner(props: { readonly updates: UpdateController }) {
  const dismissed = signal<string | null>(null)
  const entries = () => {
    const notice = updateBannerNotice(props.updates.state(), dismissed())
    if (notice === null) return []
    const phase = props.updates.state().phase
    return [{ key: `${notice.version}:${phase}:${notice.tone ?? 'none'}`, notice }]
  }

  return (
    <Each of={entries()} key={(entry) => entry.key}>
      {(entry) => (
        <Banner
          text={() => entry().notice.text}
          tone={() => {
            const tone = entry().notice.tone
            return tone === 'success' || tone === 'error' ? tone : undefined
          }}
          icon={() => (entry().notice.spinning === true ? 'LoaderCircle' : undefined)}
          holdMs={() => (entry().notice.persistent === true ? null : undefined)}
          progress={() => {
            const progress = entry().notice.progress
            return progress === undefined ? undefined : Math.round(progress * 100)
          }}
          actions={() =>
            entry().notice.actions.map((action) => ({
              label: LABELS[action],
              onClick: () => {
                if (action === 'later') {
                  dismissed.set(entry().notice.version)
                  return
                }
                if (action === 'download') {
                  void props.updates.download()
                  return
                }
                if (action === 'open') {
                  void props.updates.openDownload()
                  return
                }
                void props.updates.install()
              },
            }))
          }
          onDone={() => {
            const notice = entry().notice
            if (notice.tone === 'success' && notice.version === '') props.updates.clearLatest()
            else dismissed.set(notice.version)
          }}
        />
      )}
    </Each>
  )
}
