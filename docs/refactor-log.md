# 重构日志

本页只保留当前有用的信息：待决问题、生效中的偏差与裁决、nsh 迁移约束。执行过程与已完成事项以代码、测试和提交记录为准；需要历史记录时用 `git log -- docs/refactor-log.md` 或按标题搜索。

新增记录只写「为什么这样做」「与方案哪里不一致」「还没决定什么」。

## 待决问题

- **Journal 保留期限与时间线独立索引**（2026-12-03）：omp 会话文件是对话内容的唯一来源，Journal 仍完整复制工具帧；`integrity` 把序号无空洞当硬约束，当前没有保留策略可删行。需先把时间线索引改为由 omp 会话重建（ADR-005 待做），再决定 Journal 只保留产品事件（策略裁决、检查点、用量、交互）。
- **Journal 压缩后 VACUUM**（2026-11-26）：压缩只把空闲页还给 freelist，SQLite 文件不会缩小；VACUUM 是整库操作，`storage-sqlite` 的 sql-guard 禁止。是否在迁移或压缩后由内核统一执行一次 VACUUM（代价约一倍临时磁盘与一次整库重写）待裁决。
- **检查点体积与保留策略**（2026-12-03）：`checkpoints/<hash>.git` 每轮写入整棵工作树，实测单工作区 62 MB pack / 7,470 个对象；ADR-010 的大文件阈值与排除规则未实现，也没有保留策略与 `git gc`。待裁决：补排除规则（`node_modules`、构建产物、大二进制），或保留最近 N 轮并定期 gc。
- **写租约续租**（2026-12-01）：`WriteLeaseService` 默认 TTL 60 秒且无续租，长轮次 60 秒后同一工作区可被另一线程取得租约。待裁决：补心跳续租或调大 TTL。
- **engine-omp 两处官方实现替换**（2026-11-14）：
  - `ports/draft-controls.ts` 的思考梯子自实现 `resolveThinkingLevelForModel`；官方实现接受 `off` / `inherit`、认 `thinking.effortMap` 别名、未知值返回 `undefined`，替换前需裁决入口页胶囊如何显示 `off` / `auto`。
  - `ports/model-helpers.ts` 的 `enabledModels` 匹配器只做精确与 glob 匹配；官方 `filterAvailableModelsByEnabledPatterns` 还认角色别名与裸子串，替换会改变“模型是否启用”的边角结论。
- **浏览器 agent 驱动流光环的驱动源**（2026-12-16）：`agent-ring.tsx` 与 `BrowserRuntime.setDriven` 已完成，但面板是应用内 WebView2，omp browser 工具走 relay / 扩展 / CDP 驱动外部 Chromium，当前没有生产调用方调用 `setDriven`。待裁决：在 nsh 实现 relay 桥与 WebView2 CDP 适配、面板改接外部 Chromium，或面板只做用户查看器（流光环仅随未来宿主报告点亮）。
- **智能界面「复制为图片」缺失**（2026-12-16）：原版依赖 Electron `capturePage`，nsh `WebViewRef` 没有截图 API，卡片暂不提供该按钮，导出 HTML 可用；待 nsh 提供截图能力后补。
- **发布打包链未适配 nsh 产物**（2026-12-16）：`tooling/release/` 仍按 electron-builder / electron-updater 产物（NSIS setup + blockmap + latest.yml）工作，`electron-builder.yml` 已随旧构建配置删除，仓库地址改为从根 `package.json` 读取。下一次发包前需改为 nsh package / `nsh/updater` 的产物与清单格式。
- **MCP 在线目录来源**（2026-11-26）：Smithery 停服后 omp 19 删除目录 SDK，`mcp.catalog` 恒返回空数组；待裁决撤掉搜索框与结果区、换用可用目录源，或保留入口并提示目录已下线。
- **令牌生成器来源缺失**（2026-12-16）：`bun run nsh:tokens` 读取的 `packages/design-system/src/tokens/*.css` 在旧界面清理时删除，脚本当前报 ENOENT；令牌事实现在位于 `apps/desktop/nsh.json` 与 `packages/design-system/src/nsh/theme/tokens.generated.ts`。待裁决恢复 CSS 来源，或改为直接维护生成物并移除该脚本。
- **安全与凭据遗留**（ADR-008）：L2 受限令牌 / 低完整性级别与工作区外写入拒绝、网络白名单代理强制面、审批超时配置化、账号 / OAuth 凭据迁移、WorkBuddy 账号令牌与 `models.yml` 反代 `baseUrl` 凭据迁移。
- **WorkBuddy 反代增强项**（2026-11-03）：模型级休息（按账号与模型）、按账号并发上限、会话亲和 / 会话级钉号；免费窗口账本仍读 magpie 的 `usage.jsonl`，单独运行 Poietica 时该格不出现。
- **附件预览边界**（2026-12-15）：pending / started 气泡图片的 `previewData` 不落盘（重启后草稿缩略图靠 sha256 重建，发送中的 SubmissionJSON 不再携带 previewData）；本地预览读取上限 1.5 MB。

## 偏差与裁决

### nsh 原生迁移（2026-12-13 至 2026-12-16）

架构已切换为纯 nsh 原生客户端（`apps/desktop`，TSX + Rust 扩展 `poietica-native`）+ Core + Runtime；旧 Electron/React 源码、`ui-kernel`、`host-kernel`、`conversation-kit`、`features/update`、旧构建配置与像素工具链已删除（提交 `a1ac6aff`）。界面按迁移前的原版实现与截图基准逐页复刻。

**nsh 平台约束**（写代码前需遵守）：

- nsh 运行时为 Rust + QuickJS（LLRT），模块名不带 `node:` 前缀，使用裸模块名 `path`、`fs/promises`；`node:` 前缀只用于 `tooling/**` 与 Bun 侧代码。
- 组件函数只在首帧执行一次；把信号求值成局部变量或 props 快照会冻结在首帧（包括 `Menu` / `Popover` 的 children 只构造一次）。会变化的状态传取值函数或信号，并在 JSX 中求值；令牌颜色通过函数每次现取，不在模块顶层缓存。
- 条件渲染用 `<If when={...}>`，`when` 直接传对象本身（传比较结果会把泛型推断为 boolean）；`Each` 与 `If` 是全局标识符，无需且不能 import。`Each` 的 children 参数为 `(item: () => T, index: () => number)`，key 回调第二参是数字；`List` 的格子会复用，行级展开 / 悬停状态放在父层按 key 的 signal 中。
- nsh 按设备像素取整布局长度：1 个设备像素的卡框与分隔线使用 `hairline()`（`1 / pixelRatio()`），直接写 `1` 在 150% 缩放下会画成 2 个物理像素。
- `Intl.RelativeTimeFormat` 与 `toLocaleString` 跟随应用语言，中文日期与相对时间需自行格式化。
- nsh 的 stdin 等待队列上限为 1 MiB：`CoreClient` 将超过 256 KiB 的请求按 256 KiB 切片写入（`apps/desktop/src/host/stdin-slices.ts`）。
- 图标使用 `nsh-icon` 的 Lucide 名称表；文件类型与品牌标记使用预栅格 PNG data URI（nsh 只打包应用目录内文件，TS 跨包导入不受限）。
- `DiffView` 需要显式高度；`Overlay` 使用 `class="inset-0"` 铺满窗口；`TextView` 通过 `renderCodeBlock` 自绘代码块抬头；Canvas conic gradient 的 `startAngle` 需由 signal 推进（传 AnimatedNode 会得到 NaN）。
- nsh 侧不为 UI 拉入 zod 契约或 omp 类型：`@oh-my-pi/pi-ai` 会把 `@types/node` 拖进类型图并覆盖 nsh 环境声明，`ui-nsh` 对契约形状使用本地轻形状并保持与 contract 同步。

**遗留偏差与限制**：

- 窗口控制为自绘按钮，失去 Win11 最大化按钮的 snap 悬停面板；CJK 600/700 合成加粗，用户已接受（E-01 / E-03）。
- 未识别工具抽屉退成 JSON 展示；`DiffView` 高度按首尾公共行估算；行内文件引用保持代码字形；流式正文没有逐段波浪淡入（E-05 / E-06 / E-07 / E-08）。
- 存储页短棒入场与转圈、Python 忙碌图标、模型角色折叠过渡为静态实现；反向代理 Tooltip 与复制对勾有简化；一次性定时任务使用 `YYYY-MM-DD HH:MM` 文本胶囊（E-11 / E-13 / E-14 / E-17 / E-20）。
- 旧轮回复操作使用悬停显隐（nsh 无 focus-within）；异常停止（aborted / error）默认收起过程，按用户验收要求偏离原版始终摊开的行为。
- 智能界面复制为图片、浏览器 agent 驱动源、发布打包链、令牌生成器来源均见待决问题。

**已关闭项**：E-10、E-15、E-18、E-19、E-21、E-22、E-23、E-24、E-25 已随迁移完成；minimap 动效与滚顶加载、浏览器缩放 / 元素拾取 / 标签并入右坞、终端 ConPTY（`ext/poietica-native/src/pty.rs`）、附件草稿缩略图与灯箱、设置页 `hairline()` 细线均已完成。凭据保险库（`features/secrets/src/vault` + `NativeCrypto` DPAPI）、`shell.trashItem`、原生文件夹 / zip / 保存对话框与智能界面 WebView 卡片已迁移。

### 产品与运行时裁决

- **删除只读档**（2026-11-22）：`Posture` 与策略预设恢复三档 `ask` / `auto-edit` / `full-access`；存量 `read-only` 前向迁移为 `ask`；网络出口不再有单独的“关闭”档，硬关网络需另立独立开关。
- **Python 改为复用系统解释器**（2026-11-22）：不随包安装或删除 Python；`python.status` 增加 `outdated`，删除 `python.remove` / `python.busy`；探测 `py -0p`、注册表、PATH、`%LOCALAPPDATA%\Programs\Python` 与 Program Files 并实跑验证；uv / Astral 管理的解释器默认不算系统 Python；安装钉住官方 3.15.2，最低版本 3.11；启动时清理旧 `tools/python` 与 staging 目录；界面无删除按钮。
- **定时任务对齐 ZCode 调度模型**（2026-11-22）：schema v2 / v3 增加原子认领与僵尸回收、`<automationId>:<scheduledFor>` 幂等运行键、失败退避、`max_runs` / `end_at`，`schedule_rule` 为唯一调度事实、cron 仅作兼容展示；调度器留在 Core；一次性任务错过即终态；`runNow` 直接派发；保留每任务 `catchUp` 选项；列表与编辑器显示 `lastError` / `retryAt`。
- **定时任务的提交来源**（2026-11-19）：`SubmissionView.origin` / `conversation_submissions.origin` 区分 `user` 与 `automation`；automation 提交不画用户气泡、不进取回文字、不参与首句自动起名；界面用居中系统条显示任务指令原文；线程名取任务名；提交错误码文案收在 `product-model` 的 `submissionErrorText`。
- **存储账目**（2026-12-03）：存储页「Agent 数据」不计 `native-home`（omp 原生模块归入内置工具，是随版本变化的常数）；浏览器缓存回收覆盖 `run/daemons/.../omp.browser.*.profile` 与 `browser-profiles/<浏览器名>-<hash>` 两类 profile；Journal 压缩只改写载荷不删行；`models.db` 的三代策略保持不变。
- **Runtime worker 分派**（2026-11-17）：`runtime-entry` 必须先调用 `dispatchChildMode` 再进入 runtime 主模式，否则 omp 的 eval worker 子进程会落进 runtime 模式并以 `badArguments` 退出，`computer` 工具不可用。
- **omp 升级记录**：18.16.0 → 19.1.0 与 19.1.0 → 19.1.1 的变更报告归档在 `docs/omp-upgrades/`；升级按 ADR-013 执行。
- **数据迁移**：按 ADR-004 执行；备份在迁移成功后删除，失败保留最近一份。
- **日志**：级别语义、记录 schema 与脱敏边界见 `packages/logging/README.md`；Core 与 Runtime 各自写 `logs/` 下的 JSONL（本地日历日、保留 7 天、生产不落 debug），客户端日志经 nsh 平台输出；日志不承载会话事实。
