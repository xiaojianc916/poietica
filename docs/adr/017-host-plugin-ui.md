# ADR-017：Host 插件 UI 不启用，只交付工具、命令与设置

状态：已裁决（nsh 0.12.0 验证不通过）。

## 决策

Host 插件只交付工具、命令与设置三类贡献，不提供插件 UI。产品内的插件界面仍是 Poietica 自己的设置页分区，插件不能向应用注入任意视图。

## 依据

- 本机 nsh 0.12.0（7b4d3a7）的 CLI 为 init / build / test / check / dev / package / run / keygen / upgrade / add / vendor / remove / update / component / compat / update-manifest / certify。没有生成或加载第三方 UI 包（`.nshpkg`）的命令，也没有插件信任库、撤销与 accepted-build 概念。
- `capabilities` 写在应用级 `nsh.json`，约束整个应用：fs、network、process、webview 等授权不按视图切分。应用内新建的视图与主窗口同进程，继承 `poietica-native` 与全部应用授权，没有按视图指定 native registry 的入口。
- `nsh package` / `nsh update-manifest` / `nsh certify` 服务应用自身的发布签名与更新清单，不是第三方 UI 包的独立 roots、TrustStore、minRuntime 与 build 防回滚。
- 因此第 14.10 节要求的五项门禁（独立原生 AppView、特权 native registry 隔离、非 null capability grant 与 VM limits、签名 `.nshpkg` 验证、`host.call/post/on` 实例隔离）在当前宿主上无法验证，按计划停止在此，不实现最小只读页面。

## 后果

- Host 插件进程与 Core 之间只有 `host.init` / `exec / cancel` 工具通道、`host.event` 白名单投递与日志、进度通知，没有任意 Core / DB / Host RPC；插件界面需求由插件声明工具，由会话与设置页呈现。
- 等 nsh 提供按视图的 native registry、显式 grant 与 VM limits、签名 UI 包与撤销后，再按 14.10 顺序重新评估；届时 Host Service 插件不需要改动，UI 属于独立产物与独立信任模型。
