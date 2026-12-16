# @poietica/feature-secrets

凭据库（ADR-008）：以 DPAPI 加密保存凭据，磁盘只存密文；系统加密不可用时拒绝保存。

## 子入口

- `contract`：`secrets.lease` / `secrets.put` / `secrets.delete`，均为 `owner: 'host'`、`callers: ['core']`，只允许 Core 调用；nsh 客户端由 `CoreClient` 应答。
- `vault`：`createSecretVault`（加解密、落盘、坏条目跳过记日志），注入 `SecretCipher`；客户端使用 `poietica-native` 的 `NativeCrypto`（Windows DPAPI）实现。

## 使用方式

Core 模块按命名空间取用：`model-api-keys`（models 的服务商 API Key）、`omp-settings`（agent-settings 的凭据类设置）。Core 不持久化凭据：每次启动取回，只放在内存里交给引擎运行时层。
