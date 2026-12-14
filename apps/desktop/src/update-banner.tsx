import { Banner } from '@poietica/design-system/nsh'
import { signal } from 'nsh'
import type { UpdateController } from './update-controller'
import { updateBannerNotice } from './update-notice'

/*
 * 更新横幅（照 features/update/src/ui/update-banner.tsx 的判据与动作）。
 *
 * 判据（有没有未了的事决定留不留）与形制（design-system 的通用 `Banner`）照原版：
 * available 由人决定下不下（「下载」「稍后」两键）；downloading 与 ready 常驻 —— 前者淡出
 * 等于把人晾在「不知道下到哪了」，后者带着唯一的安装入口。
 *
 * 全部属性传取值函数：nsh 的组件体只跑一次，求值结果当 props 传进来会冻在首帧
 * （下载中那句百分比就是这条踩出来的）。
 */

const LABELS = { download: '下载', later: '稍后', install: '重启并安装' } as const

export function UpdateBanner(props: { readonly updates: UpdateController }) {
  /* 用户点过「稍后」的版本：同一版本不再弹（原版 store.dismiss 的同一档语义）。 */
  const dismissed = signal<string | null>(null)
  const notice = () => updateBannerNotice(props.updates.state(), dismissed())

  return (
    /* `when` 直接给对象本身（null 是 falsy）：写成 `notice() !== null` 会把泛型推成 boolean，
     * 子函数的取值函数于是变成 boolean。 */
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
                void props.updates.install()
              },
            }))
          }
          onDone={() => {
            /* 「已是最新」说完自己走；其余按版本号记下来，不再弹同一条。 */
            if (current().tone === 'success' && current().version === '') props.updates.clearLatest()
            else dismissed.set(current().version)
          }}
        />
      )}
    </If>
  )
}
