# @poietica/browser

内置浏览器：右坞或整页里的 WebView 面板，支持多标签、地址栏、缩放与页面元素拾取；用户面板与 agent 工具共用同一组标签页。omp 的 browser eval API 经 relay 驱动外部 Chromium，与本面板互不相通。

## 职责

- **面板与标签**：`ui/browser-page.tsx` 用 nsh `WebView` 渲染每个标签页，浏览器标签并入 workbench 右坞标签条；每个标签拥有独立且常驻的 WebView（`Each` 按标签 id、`If` 仅在首次有 URL 时创建），切换标签、切换右坞面板或收起右坞只切换显隐，不重建页面。`browser-runtime.ts` 持有标签、地址草稿、导航状态、最近关闭环（最多 10 项）、每标签缩放档位、导航请求序号、加载序号 `loadSeq`、WebView ref（`bindView` / `viewOf`）、变更订阅 `onChange` 与拾取命令。地址栏编辑期间的草稿不被页面导航回报覆盖；`address.ts` 按本机/内网/端口规则补全 `http` 或 `https`。
- **导航**：地址栏提交经 `Runtime.go` 递增该标签的 `navSeq` 并更新 `url`，页面组件仅在导航请求变化时更新 `src` 或调用 `ref.load`；页面内导航只更新标签状态。后退、前进、刷新/停止、缩放与错误重试都作用于对应标签的 WebView ref。`go` / `reload` 的 `source` 区分用户与 agent：agent 操作点亮驱动状态（`drivenTabs` 与流光环保留），用户导航、刷新或开始拾取时清除。
- **元素拾取**：`picker-runtime.ts` 注入页面脚本采集元素信息，经 nsh WebView 字符串消息回传；`browser-runtime` 用一次性 token 校验标签与请求，`pick-delivery.ts` 将报告作为 Markdown 附件写入输入框并按需发送。
- **agent 驱动**：Core 的 `browser_*` 工具经 `browser.host.*` Host 方法回到客户端 `BrowserAgentHost`（`ui/agent/agent-host.ts`）。`agent/driver.ts` 的 `BrowserDriver` 管理标签解析、加载等待、操作后静默与可信输入策略；`agent/page-agent.ts` 是注入页面的自包含脚本（快照与 `@eN` 引用、ref/selector/text 定位含开放 shadow DOM、点击、输入、按键、滚动、`eval` 与安全序列化）。Windows 上优先用 nsh `WebView.sendInput` 的可信点击/文本/按键（`capabilities.webview.input`），无授权或发送失败时退回 DOM 合成事件与原生 setter。
- **页面脚本的内联源码**：nsh 应用的函数经字节码编译后 `Function.prototype.toString()` 返回 `[native code]`，不能像普通 JS 那样序列化函数再注入页面。`agent/page-agent.ts` 与 `ui/picker-runtime.ts` 保持为可读的 TS 源码；运行期使用由 `scripts/generate-inline-sources.ts` 转译为 JS、Base64 编码后生成的 `*.source.generated.ts`（`browserPageAgentSource()` / `pickerRuntimeSource()` 解码）。修改这两个源文件后运行 `bun run modules/browser/scripts/generate-inline-sources.ts`，`generated-sources.test.ts` 会校验生成文件与源码一致且可求值。
- **relay**：Core 通过 `browser.relayEndpoint` 返回引擎的 relay 端口，口令由引擎按数据根写入 `relayTokenFile`；omp 的 browser 工具经 relay / 扩展 / CDP 驱动外部 Chromium。面板内 WebView 与外部 Chromium 是不同实例。
- **更多操作**：`overflow-menu.tsx` 提供缩放与最近关闭标签重开等动作。

## 子入口

| 入口             | 内容                                                                                |
| ---------------- | ----------------------------------------------------------------------------------- |
| `contract`       | `browser.relayEndpoint`（core）与 10 个 `browser.host.*`（host）方法及共享 zod 结构 |
| `core`           | 实现 `browser.relayEndpoint`，注册 11 个 `browser_*` 工具与 `builtin-browser` 技能  |
| `agent`          | 内部目录（未导出）：`BrowserDriver` 与页面脚本 `browserPageAgent`                   |
| `ui/agent-host`  | `BrowserAgentHost`：把 `BrowserRuntime` 与 WebView ref 适配为 `BrowserDriver`       |
| `picker-runtime` | 页面内元素拾取脚本                                                                  |
| `ui`             | 浏览器面板、工具栏、地址栏、更多菜单与 agent 驱动光效                               |
| `ui/runtime`     | `BrowserRuntime` 与标签状态、缩放、拾取命令                                         |
| `ui/pick`        | 拾取结果的草稿交付                                                                  |

## 对外接口

- Core 方法：`browser.relayEndpoint`。
- Host 方法（`owner: 'host'`，`callers: ['core']`）：`browser.host.list`、`open`、`history`、`close`、`snapshot`、`click`、`type`、`press`、`scroll`、`eval`。
- Agent 工具：`browser_tabs`、`browser_open`、`browser_navigate`、`browser_close_tab`、`browser_snapshot`、`browser_click`、`browser_type`、`browser_press`、`browser_scroll`、`browser_eval`、`browser_wait`；`browser_tabs` / `browser_snapshot` / `browser_wait` / `browser_scroll` 为 `read`，其余为 `write`。
- UI 命令：`browser.toggle`、`browser.newTab`、`browser.focusAddress`、`browser.pickElement`。

## 边界

- 浏览器不拥有对话、草稿或附件实体，拾取结果经 conversation 与 attachments 写入草稿；relay 是引擎与外部 Chromium 之间的私有通道。
- agent 驱动只覆盖主文档与开放 shadow DOM，不穿透 iframe；`<select>`、需要真实手势或复杂键盘导航的控件用 `browser_eval`；`alert` / `confirm` / `prompt` 由用户处理；快照不包含视觉截图。
- 浏览器标签页在所有对话间共享，agent 默认操作当前激活标签页，可用 `tabId` 指定标签，`newTab` 新建标签。首次操作会自动显示浏览器面板（无对话时切到 browser surface，有对话时打开右坞浏览器面板）。
- 架构见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
