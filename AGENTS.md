# AGENTS.md — Poietica 工作守则

架构细节见 `docs/ARCHITECTURE.md`，待决问题、偏差与历史结论见 `docs/refactor-log.md`，随包 omp 的 API 见 `docs/omp-sdk-reference.md`。文档与代码冲突时将冲突记入 `docs/refactor-log.md`；

## 编码规范

- 架构与控制流：遵循高内聚、低耦合原则；优先采用线性控制流，避免深层嵌套。
- 接口与参数：显式暴露内部状态与参数，仅在面向用户的外部接口设置默认值。
- 代码与静态约束：保持代码自解释，不编写文档与解释性注释，仅保留少量阐明设计动因（Why）的注释；以静态检查（Lint）替代人为约定。
- 测试策略：单元测试禁用 Mock，统一采用集成测试模式（允许启动辅助服务）；执行完整的文档驱动端到端（E2E）测试。
- 基于变更影响分析的精准回归测试，仅执行与变更相关的必要测试用例。

## 沟通与写作规范

- 语言与术语：全程使用中文回复与发送消息；采用学界与业界通用的技术术语，禁用生造概念、生僻词及英文生硬直译。
- 语体与修辞：采用平实客观的技术文档语体，直接陈述事实与结论；禁用口语词、拟人、比喻、夸张修辞、标题化包装及空洞概括。
- 指代与句式：指代对象须直接言明，避免读者推断；表头与分类名统一使用中性名词（如“问题”“现象”“影响”“结果”）；禁用“是 X，不是 Y”对比句式。
- 边界与不确定性：禁止防御性表达，不得以限定、转折或免责声明替代直接回答；禁止预设并否定用户未提出的推论，禁止习惯性追加“不能证明”“不能认定”“不代表”“不等于”“不足以判断”“不能保证”等否定式限定。必要的未知项、前提条件与风险须直接阐明且仅说明一次，不省略、不在各判断、来源或建议后重复附加限定声明。

## 项目结构

- Windows 本地 AI agent 桌面应用。`apps/desktop` 为 nsh 原生客户端（TSX，原生能力在 `ext/poietica-native`），`apps/core` 由 Bun AOT 编译为单个可执行文件 `poietica.exe`（`serve` 模式为 Core，`runtime` 模式为 Runtime），两者通过 stdio JSON-RPC 通信。
- Core 由 `core-kernel` 装配模块；业务域放在 `modules/<domain>/src/`，包名 `@poietica/domain-<domain>`，子入口包括 `contract`、`services`、`core`、`ui`；`packages/*` 为平台包，`apps/*` 只负责组装，`packages/api/src/contracts.ts` 与 `apps/core/src/composition/modules.ts` 是显式装配入口，新增域需登记。
- 通用 UI 控件来自 `nsh-ui`（`apps/desktop/nsh.json` 声明），功能与外壳直接导入；`packages/ui/src/controls` 只保留 `nsh-ui` 之外的领域组件、重复组合与文本选区菜单接线，不另写 `nsh-ui` 已有控件的包装（见 `docs/design/README.md`）。
- 引擎为 omp（`@oh-my-pi/*`），只经 `@poietica/runtime/contract` 接入，唯一实现为 `packages/engine-omp`；omp 随包发布，数据位于 `%APPDATA%\Poietica\omp\`，与系统全局 omp 隔离。

## 命令

- `bun run dev` 构建 Core 并启动 nsh 桌面端；`bun run check:nsh` 生成 `.nsh` 声明并做 nsh 类型检查（干净环境可直接跑）；`bun test <路径>` 运行部分测试（在仓库根执行）。
- `bun run new:package` / `bun run new:feature` 是创建包或功能的唯一入口；`bun run version:set <x.y.z>` 同步版本号并递增 `nsh.json` 构建号；`bun run release` 按 nsh 官方链路构建、签名更新清单与 OTA 包并创建 GitHub Release。
- 升级 omp：修改根 `package.json` 的 catalog 与 overrides 中四个 `@oh-my-pi/*` 版本 → `bun install` → `bun run check:omp-doc:write` 刷新 `docs/omp-sdk-reference.md` 行号锚点 → 核对代码中的「omp 知识 #N」注释 → 运行 `core:build`、`core:probe`、`bun run all`。

## 依赖与边界

- `packages/*` 只能依赖更低层（`tooling/depcruise/layers.json`）；`modules/*` 按 `tooling/depcruise/feature-tiers.json` 只依赖更低级别；域之间只经 `contract` / `services` / `ui` 协作，`services` 只有 `core` 子入口可以跨域 import。
- 只有 `packages/engine-omp` 与 `packages/runtime/src/omp-types` 能 import `@oh-my-pi/*`（`apps/core/scripts` 构建脚本除外），也只有 `apps/core` 依赖 `engine-omp`；业务只认 `@poietica/runtime/contract`，`@poietica/runtime` 不设根 barrel。
- 只能 import 本包 `package.json` 声明的依赖；第三方版本只写在根 `package.json` 的 `catalog`，子包使用 `"catalog:"`；依赖改动后运行 `bun install`；禁止循环依赖。
- 平台包、内核与 workbench 不依赖功能（`protocol` 例外，且只 import 功能的 `contract`）；功能包不依赖 workbench、protocol、apps。
- 子入口运行时约束：`core` 不使用 react / electron / zustand；`ui` 不使用 electron / react / zustand / node-pty / `bun:`；`contract` 与 `services` 只依赖 `@poietica/rpc/contract`、`@poietica/foundation`、`@poietica/runtime/contract`、`@poietica/runtime/model`、`core-kernel/events`、`core-kernel/services`、zod 与域 contract；omp 公开类型只从 `@poietica/runtime/omp-types` 取。
- 数据路径只来自 `DataLayout`；nsh 运行时使用裸模块名（`path`、`fs/promises`），不解析 `node:` 前缀；Bun 侧使用 `node:path`。内置只读默认配置放在 `config/`，经 `@poietica/config/<文件>.json` 构建期导入。

## 测试

- 使用 `bun:test`，测试放在 `src/**/__tests__/*.test.ts(x)`；`apps/desktop/*.test.tsx` 由 `bun run nsh:test` 运行，`bun test` 已排除该目录。
- 内核级测试使用 `@poietica/core-kernel/testing` 的 `createCoreHarness`；引擎替身来自 `@poietica/testing/runtime`，引擎行为变更时一致性用例同时运行 FakeEngine 与 OmpEngine；测试 logger 来自 `@poietica/testing/core`。
- 修复 bug 前先写一个在旧代码上失败的临时测试。隔离相关改动通过 `packages/engine-omp/src/__tests__/isolation.test.ts` 并运行 `bun run core:probe`。
- 测试文件可以使用裸 `Error` 与 `console`，不受子入口运行时约束，但必须被带 `bun` types 的 tsconfig 收录（`bun run lint` 中的 `editor-project-map` 检查）。
- 测试资产按长期价值管理：保留保护核心业务行为、边界与异常、接口契约、集成协作、安全边界、历史缺陷回归、并发与状态转换、资源释放及架构约束的用例；一次性验证、纯覆盖率、实现细节耦合、重复覆盖、临时调试和已过时用例在任务内删除、合并或重写。
- 删除用例前逐条确认其未承担其他用例未覆盖的行为、安全、接口契约或回归保护职责；不得因用例难写、耗时、当前实现未完成或运行失败而删除；不得以弱化断言、扩大替身范围、跳过用例掩盖缺陷。
- 测试断言面向外部可观察行为，避免锁定内部调用顺序、私有状态、精确文案与复制生产逻辑的常量清单；等待使用可观察条件或事件信号，避免固定时长休眠；捕获异常后无条件断言错误码与结果。
- 完成功能模块、较大重构或专项质量审查时同步审查相关测试资产，报告删除、合并、重写、保留的用例及理由与发现的测试缺口；临时验证与调试用例停留在开发阶段，任务结束前清理，不进入正式套件。
- 判断测试质量采用行为价值、故障检测能力、独立覆盖价值、重构稳定性与维护成本；数量、行数与覆盖率不作为主要标准，也不将用例变少等同于质量提高。

## 工作方式

- 改动只覆盖任务点名范围，不进行范围外的重构。
- 提交信息格式为 `<type>(<scope>): <中文说明>`（type 取 feat / fix / refactor / test / docs / chore）。
- 凭据由 Host 凭据库（DPAPI）持有；Core 通过仅允许 Core 调用的 `secrets.lease` 按需取用；手动设置的 API Key 不写入引擎配置。
- 唯一引擎为 omp；目标拓扑与事实归属见 `docs/adr/`。
