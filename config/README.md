# 内置默认配置

这个目录是**随客户端发布的内置默认配置**：只读、随版本走，不随用户数据变化。
工具链配置（`biome.json`、`bunfig.toml`、`tsconfig*.json` 等）仍留在仓库根，两者不要混。

## 文件

| 文件               | 用途                                               |
| ------------------ | -------------------------------------------------- |
| `default.json`     | 产品级默认链接（仓库地址、文档地址）               |
| `mcp-servers.json` | MCP 精选服务名单；在线目录之外的「装上就能用」条目 |

## 读取方式

- 包名 `@poietica/config`，经 `config/package.json` 的 `exports` 暴露 JSON；代码按 `@poietica/config/<文件>.json` 在构建期导入。
- 当前 nsh 客户端尚未接入 `@poietica/config`：帮助菜单的两个链接由 `apps/desktop/src/app.tsx` 常量提供，MCP 页不展示精选名单（见 `docs/refactor-log.md`）。新增文件仍要同步 `config/package.json` 的 `exports`。
- 读取与校验由使用方负责；形状不符应在构建或启动阶段失败，不静默降级。

## 不放在这里

- 用户可改的设置：归各功能存储与客户端 Host 状态（`host.json`、omp 配置、SQLite 等）。
- 凭据与 API Key：归客户端凭据库（`features/secrets/vault` + Windows DPAPI，ADR-008）。
- 构建期才需要的工具配置：留在仓库根或 `tooling/`。
