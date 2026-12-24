import { Banner } from '@poietica/design-system'
import type { UpdateController } from './update-controller'
import { UPDATE_ACTION_LABELS, type UpdateBannerAction, updateBannerNotice } from './update-model'

export interface UpdateBannerProps {
  readonly updates: UpdateController
  readonly onInstall: () => void
}

function runAction(
  updates: UpdateController,
  onInstall: () => void,
  action: UpdateBannerAction,
  version: string,
): void {
  if (action === 'later') {
    updates.dismiss(version)
    return
  }
  if (action === 'download') {
    void updates.download()
    return
  }
  if (action === 'open') {
    void updates.openDownload()
    return
  }
  onInstall()
}

export function UpdateBanner(props: UpdateBannerProps) {
  const entries = () => {
    const state = props.updates.state()
    const notice = updateBannerNotice(state)
    if (notice === null) return []
    return [{ key: `${notice.version}:${state.phase}:${notice.tone ?? 'none'}`, notice }]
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
              label: UPDATE_ACTION_LABELS[action],
              onClick: () => runAction(props.updates, props.onInstall, action, entry().notice.version),
            }))
          }
          onDone={() => {
            const notice = entry().notice
            if (notice.tone === 'success' && notice.version === '') props.updates.clearLatest()
          }}
        />
      )}
    </Each>
  )
}
