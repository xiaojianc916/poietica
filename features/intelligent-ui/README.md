# @poietica/feature-intelligent-ui

对话内智能界面：agent 写一段 HTML，在对话里渲染成可交互界面；界面能把用户的选择写成状态、登记调整控件，并在下一句话时交给模型。

## 职责

- `contract`：共享常量（外壳地址、CDN 白名单、随包库清单、设计令牌名、图示色阶、各项上限、预检尺寸与超时）、HTML 规则（视口高度单位校验、本地图片引用扫描）、外壳页与随包库正文（`shell.ts`、`vendor*.ts`），状态两条 Core RPC 与导出、预览主题三条 Host RPC；`intelligentUi.look` 由 Host 应答当前主题与令牌 CSS（Core 预检使用）。外壳按 `INTELLIGENT_UI_RAMPS` 生成 `c-{name}` 色阶类（浅色 50 填充 / 600 描边 / 800 标题，深色 800 / 200 / 100）与 SVG 预置类（`.t`、`.ts`、`.th`、`.arr`、`.box`、`.leader`）。
- `core`：注册内置技能 `intelligent-ui`（核心指南正文，`references/<module>.md` 提供 diagram / chart / mockup / interactive / art 按需参考，经 `skill://intelligent-ui/references/<module>.md` 读取）与 agent 工具 `intelligent_ui`（参数校验，`streamInput` 边写边推）、`intelligent_ui_preview` 与 `intelligent_ui_chart`（由标签、系列、单位直接生成主题化 Chart.js HTML）；`html-source.ts` 解析 `html` 或 `path`（校验大小、拒绝视口高度单位、把本地图片内联成 data URI）；`preview.ts` 用 Bun.WebView 离屏渲染同一外壳并返回 PNG 截图、内容高度与 console 输出；状态表 `intelligent_ui_states`（model / view / tweaks）；向 conversation 的 `TurnContextRegistry` 登记「上次交给模型之后变过的状态」，随下一句交给模型；线程删除经 `conversation.threadRemoved` outbox 清账，启动时对账。
- `ui`：WebView 外壳页（`shellHtml` 带 CSP 与 token 封套消息）、`bridge` / `session` / `export` / `height-cache` / 随包库（d3、Chart.js、Kubai Icons）；`IntelligentUiCard` 在定稿后一次性挂载界面（`path` 或内联图片解析后的 HTML 从工具结果 `details.html` 取回），执行期间只显示占位块；挂载后负责高度跟随、淡入、悬停工具条、调整面板、展开对话框与导出 HTML。

随包库许可：d3（ISC）、Chart.js（MIT）、Kubai Icons（MIT），版本见 contract 的 `INTELLIGENT_UI_LIBRARIES`，与本包 `package.json` 一致。

功能分级 4（插件）：依赖 conversation（`core-api`）与 runs（`core-api`）；conversation 不认识它，工具卡通过装配层注入的 `ToolCardRenderer` 渲染。
