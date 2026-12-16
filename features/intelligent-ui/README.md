# @poietica/feature-intelligent-ui

对话内智能界面：agent 写一段 HTML，在对话里渲染成可交互界面；界面能把用户的选择写成状态、登记调整控件，并在下一句话时交给模型。

## 职责

- `contract`：共享常量（外壳地址、CDN 白名单、随包库清单、设计令牌名、各项上限），状态的两条 RPC（`intelligentUi.getState` / `intelligentUi.setState`，Core），以及导出相关的接口（`intelligentUi.copyImage` / `intelligentUi.exportHtml`）；nsh 客户端由装配层实现导出 HTML 与打开文件夹，复制为图片缺少 nsh 截图 API，暂不提供按钮（见 `docs/refactor-log.md`）。
- `core`：注册 agent 工具 `intelligent_ui`（参数校验，`streamInput` 边写边推）与 `intelligent_ui_guide`；状态表 `intelligent_ui_states`（model / view / tweaks）；向 conversation 的 `TurnContextRegistry` 登记「上次交给模型之后变过的状态」，随下一句交给模型；线程删除经 `conversation.threadRemoved` outbox 清账，启动时对账。
- `ui-nsh`：WebView 外壳页（`shellHtml` 带 CSP 与 token 封套消息）、`bridge` / `session` / `export` / `height-cache` / `vendor.generated` 随包库（d3、Chart.js、Lucide）；`IntelligentUiCard` 负责流式预览、定稿渲染、高度跟随、调整面板、展开对话框与导出 HTML。

随包库许可：d3（ISC）、Chart.js（MIT）、Lucide（ISC），版本见 contract 的 `INTELLIGENT_UI_LIBRARIES`，与本包 `package.json` 一致。

功能分级 4（插件）：依赖 conversation（`core-api`）与 runs（`core-api`）；conversation 不认识它，工具卡通过装配层注入的 `ToolCardRenderer` 渲染。
