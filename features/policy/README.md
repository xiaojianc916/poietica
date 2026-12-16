# @poietica/feature-policy

执行策略与授权管理（ADR-008）：工具调用前裁决放行 / 询问 / 拒绝，维护 24 小时「本会话都批准」记录，并向统一设置注册表提供 `policy.preset`。

## 职责

- **裁决**：`policy.check` 对一次工具执行返回 `allow` / `ask` / `deny`，按会话姿态（`ask` / `auto-edit` / `full-access`）、工具分类、命令、路径与网络目标判断，并把 `policy.decided` 写入 Journal。未知工具按高风险询问；只读档已删除。
- **放行记录**：用户选「本会话都批准」后写 `policy_grants`（24 小时）并记录 `policy.granted`；`policy.grants.list` 列出未过期记录，`policy.grants.revoke` 撤销并写 `policy.revoked`。
- **网络规则**：`network.allowlist` / `network.not_allowlisted` / `network.unparsed` 只进入裁决结果，不拦截实际流量。
- **服务与设置**：`PolicyServiceToken`、`PolicyAudit`；设置项 `policy.preset`（默认 `auto-edit`）；表由本功能迁移创建。
- **界面（`ui-nsh`）**：设置页「授权管理」列出未过期放行记录并可逐条撤销。

## 子入口

| 入口       | 内容                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| `contract` | `policy.check`、`policy.grants.list`、`policy.grants.revoke`；`PolicyPreset` / `PolicyDecision` 等实体 |
| `core`     | 策略判定、放行记录仓储、审计事件写入与设置项注册                                                       |
| `core-api` | `PolicyServiceToken` 与服务类型                                                                        |
| `ui-nsh`   | 授权管理页与 `PolicyGrantsSession`                                                                     |

## 边界

Core 在执行策略前调用本功能；Worker 通过 ARP `policy.check` 走同一条裁决逻辑。策略层负责裁决与记录，不执行 OS 级隔离（见 [ADR-008](../../docs/adr/008-credentials.md)）。
