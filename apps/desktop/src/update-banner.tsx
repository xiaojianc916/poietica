import { Banner } from '@poietica/design-system/nsh'
import { signal } from 'nsh'
import type { UpdateController } from './update-controller'
import { updateBannerNotice } from './update-notice'

const LABELS = { download: '下载', later: '稍后', install: '重启并安装', open: '打开下载页' } as const

export function UpdateBanner(props: { readonly updates: UpdateController }) {
  const dismissed = signal<string | null>(null)
  const notice = () => updateBannerNotice(props.updates.state(), dismissed())

  return (
    <If when={notice()}>
      {(current) => (
        <Banner
          text={() => current().text}
          tone={() => current().tone}
          icon={() => (current().spinning === true ? 'LoaderCircle' : undefined)}
          holdMs={() => (current().persistent === true ? null : undefined)}
          progress={() => current().progress}
          actions={() =>
            current().actions.map((action) => ({
              label: LABELS[action],
              onClick: () => {
                if (action === 'later') {
                  dismissed.set(current().version)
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
            if (current().tone === 'success' && current().version === '') props.updates.clearLatest()
            else dismissed.set(current().version)
          }}
        />
      )}
    </If>
  )
}
