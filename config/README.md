# 内置默认配置

这个目录是**随客户端发布的内置默认配置**：只读、随版本走，不随用户数据变化。
工具链配置（`biome.json`、`bunfig.toml`、`tsconfig*.json` 等）仍留在仓库根，两者不要混。

## 文件

| 文件               | 用途                                                                     |
| ------------------ | ------------------------------------------------------------------------ |
| `default.json`     | 产品级默认值（仓库地址、文档地址），外壳与功能共用                       |
| `mcp-servers.json` | MCP 名单页的精选服务；在线目录（Smithery/omp）之外的「装上就能用」那几条 |

## 怎么被读走

- 代码经数据包 `@poietica/config/<文件>.json` 构建期导入，例如
  `import defaults from '@poietica/config/default.json'`。读取与校验归使用方：
  `features/extensions/src/ui/catalog.ts` 在模块加载时用 zod 校验名单形状；
  形状不对直接构建或启动失败，不静默降级。
- `apps/desktop/electron-builder.yml` 的 `extraResources` 把本目录的 JSON 原样复制到安装包的
  `resources/config/`，给运行期读取与排查留一份正本。

新增一个配置文件要同步三处：本目录的文件、`config/package.json` 的 `exports`、
`electron-builder.yml` 的 `extraResources` 过滤清单。

## 不放在这里

- 用户可改的设置：归各功能的存储（`preferences.json`、omp 配置、SQLite 等），不放默认值副本。
- 凭据与 API Key：归 Host 的 safeStorage 凭据库（ADR-008）。
- 构建期才需要的工具配置：留在仓库根或 `tooling/`。
