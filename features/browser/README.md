# @poietica/feature-browser

内置浏览器：右坞或整页里的 WebView 面板，支持多标签、地址栏、缩放与页面元素拾取；agent 的 browser 工具经 omp relay 驱动外部 Chromium。

## 职责

- **面板与标签**：`ui/browser-page.tsx` 用 nsh `WebView` 渲染每个标签页，浏览器标签并入 workbench 右坞标签条；每个标签拥有独立且常驻的 WebView（`Each` 按标签 id、`If` 仅在首次有 URL 时创建），切换标签、切换右坞面板或收起右坞只切换显隐，不重建页面。`browser-runtime.ts` 持有标签、地址草稿、导航状态、最近关闭环（最多 10 项）、每标签缩放档位、导航请求序号、拾取命令与 `driven` 状态。地址栏编辑期间的草稿不被页面导航回报覆盖；`address.ts` 按本机/内网/端口规则补全 `http` 或 `https`。
- **导航**：地址栏提交经 `Runtime.go` 递增该标签的 `navSeq` 并更新 `url`，页面组件仅在导航请求变化时更新 `src` 或调用 `ref.load`；页面内导航只更新标签状态。后退、前进、刷新/停止、缩放与错误重试都作用于对应标签的 WebView ref。
- **元素拾取**：`picker-runtime.ts` 注入页面脚本采集元素信息，经 nsh WebView 字符串消息回传；`browser-runtime` 用一次性 token 校验标签与请求，`pick-delivery.ts` 将报告作为 Markdown 附件写入输入框并按需发送。
- **relay**：Core 通过 `browser.relayEndpoint` 返回引擎的 relay 端口，口令由引擎按数据根写入 `relayTokenFile`；omp 的 browser 工具经 relay / 扩展 / CDP 驱动外部 Chromium。面板内 WebView 与外部 Chromium 是不同实例，`BrowserRuntime.setDriven` 为驱动光效提供状态，生产驱动源待接（见 `docs/refactor-log.md`）。
- **更多操作**：`overflow-menu.tsx` 提供缩放与最近关闭标签重开等动作。

## 子入口

| 入口             | 内容                                                             |
| ---------------- | ---------------------------------------------------------------- |
| `contract`       | `browser.*` 方法、通知、`BrowserState` / `PickedElement`、错误码 |
| `core`           | 只实现 `browser.relayEndpoint`，从引擎取 relay 端口或 `null`     |
| `picker-runtime` | 页面内元素拾取脚本                                               |
| `ui`             | 浏览器面板、工具栏、地址栏、更多菜单与 agent 驱动光效            |
| `ui/runtime`     | `BrowserRuntime` 与标签状态、缩放、拾取命令                      |
| `ui/pick`        | 拾取结果的草稿交付                                               |

## 对外接口

Core 方法为 `browser.relayEndpoint`。契约中的 `browser.*` 宿主方法保留旧宿主接口形状，当前 nsh 客户端由本地 `BrowserRuntime` 实现标签、导航、缩放与拾取状态。UI 命令：`browser.toggle`、`browser.newTab`、`browser.focusAddress`、`browser.pickElement`。

## 边界

浏览器不拥有对话、草稿或附件实体，拾取结果经 conversation 与 attachments 写入草稿；relay 是引擎与外部浏览器之间的私有通道。架构见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
