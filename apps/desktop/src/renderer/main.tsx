import './styles.css'
import { withViewTransition } from '@poietica/design-system'
import { appContract } from '@poietica/protocol'
import { engineErrorMessages } from '@poietica/runtime-protocol'
import { createUiKernel, KernelProvider } from '@poietica/ui-kernel'
import { Workbench, workbenchFeature } from '@poietica/workbench'
import { createRoot } from 'react-dom/client'
import { uiFeatures } from './features.generated'

/*
 * 量一次系统滚动条多宽，写成 --desktop-scrollbar-size：surface.css 两处 inset-inline
 * 靠它让开滚动条，漏掉这一步兜底成 0px、实色带铺满整宽压住滚动条。量法照 legacy：
 * 一个离屏的强制滚动盒，边框盒宽减内容盒宽。
 */
const scrollbarProbe = document.createElement('div')
scrollbarProbe.style.position = 'absolute'
scrollbarProbe.style.inlineSize = '100px'
scrollbarProbe.style.blockSize = '100px'
scrollbarProbe.style.overflowY = 'scroll'
scrollbarProbe.style.visibility = 'hidden'
document.body.append(scrollbarProbe)
document.documentElement.style.setProperty(
  '--desktop-scrollbar-size',
  `${String(scrollbarProbe.offsetWidth - scrollbarProbe.clientWidth)}px`,
)
scrollbarProbe.remove()

const kernel = createUiKernel({
  features: [workbenchFeature, ...uiFeatures],
  errorMessages: { ...engineErrorMessages, ...appContract.errorMessages },
  validateResults: import.meta.env.DEV,
  /* 打包版只生成 info 及以上：debug 是高频诊断，不经 IPC、也不落盘 */
  logLevel: import.meta.env.DEV ? 'debug' : 'info',
  /*
   * 换路由的补间：浏览器先拍旧画面，再在 update 里把路由落地（helper 内部 flushSync，
   * 否则新快照拍在旧 DOM 上，补出来是同一张脸）。内核只认这个签名，实现在 design-system，
   * ui-kernel 不认识它。
   */
  routeTransition: (update, type) => {
    withViewTransition(update, { type })
  },
})
await kernel.start()
createRoot(document.getElementById('root')!).render(
  <KernelProvider kernel={kernel}>
    <Workbench />
  </KernelProvider>,
)
