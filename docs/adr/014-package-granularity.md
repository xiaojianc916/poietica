# ADR-014：业务域边界与包粒度

## 决定

- 进程边界不变：Desktop（nsh）→ Core（业务与持久化）→ Runtime（omp 生命周期）。
- 基础包按变化原因收敛，而不是按名词拆分：`foundation`、`rpc`（含 `./contract`）、`api`、`runtime`、`storage`（`./files`、`./sqlite`）、`process`（含 `./windows-job`）、`git`（含 `./diff`）、`ui`（`./controls`、`./workbench`）、`logging`、`testing`（`./core`、`./runtime`）、`core-kernel`、`engine-omp`。
- `@poietica/runtime` 不提供根 barrel：`contract`/`model`/`kernel`/`manager`/`layout`/`omp-types` 各自是子入口，Desktop 只引用 `layout`，Core 只引用 `contract`/`model`/`manager`。
- `omp-types` 留在 runtime 内作为纯类型叶子，`@oh-my-pi/*` 只允许出现在 `engine-omp` 与 `runtime/src/omp-types`，避免 `runtime ↔ engine-omp` 包级环。
- 功能包（`features/*`）的 `contract`/`core-api`/`core`/`ui` 子入口不变；业务域合并与 `features → modules` 改名在后续批次执行，合并时保留 Core Module ID、Contract ID 与 RPC 方法名。

## 后果

- 基础包数量从 26 降到 14（另有 27 个功能包与 2 个应用）。
- `layers.json` 与 `same-layer.json` 必须随合并更新，同层白名单只保留真实必要的边。
- 依赖检查（depcruise）按包路径判断，新增子入口不改变层级。
