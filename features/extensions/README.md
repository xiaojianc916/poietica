# @poietica/feature-extensions

技能（SKILL.md）、MCP 服务器与插件三类扩展的产品侧管理；安装、启停与状态经引擎端口落到 omp。

## 职责

- `skills.*` 列出全局或指定工作区的技能，启停、安装（目录或 zip）与删除用户技能；删除移入回收站，内置与项目技能不可删除。
- `mcp.*` 列出、写入、删除服务器，读取连接状态；`mcp.upsert` 按名字幂等写入。`mcp.catalog` 契约保留，但 Smithery 停服后引擎恒返回空数组（见 `docs/refactor-log.md` 待决）。
- `plugins.*` 列出已安装插件、查询 omp 市场、安装、卸载与启停；卸载与启停时把引擎的 not found 翻译为本契约错误码。
- `ui-nsh` 提供「技能」「MCP」两页：技能页可查看 SKILL.md（右坞文档面板，`skill-document-pane.tsx`），安装入口是技能页工具行的「安装」菜单；MCP 页管理已装服务器与新建 / 导入。加号面板通过装配层读取 `skills.list` 与 `mcp.list` / `mcp.status` 获取名册；`@poietica/config` 精选名单尚未接入。

## 子入口

| 入口         | 内容                                                                    |
| ------------ | ----------------------------------------------------------------------- |
| `contract`   | 三个命名空间的 15 个方法与 3 条通知；`SkillInstallSource` 等实体        |
| `core`       | 调引擎端口，发 `skills.changed`、`mcp.statusChanged`、`plugins.changed` |
| `ui-nsh`     | 技能页、技能文档面板、MCP 设置页与会话                                  |
| `ui-nsh/mcp` | MCP 页面、表单模型与 JSON 导入解析                                      |

## 对外接口

方法按 `skills`、`mcp`、`plugins` 分组；`skills.install`、`mcp.catalog`、`plugins.install` 使用加长的 `timeoutMs`。

错误码：`extensions.skill_not_found`、`extensions.skill_not_removable`、`extensions.invalid_skill_package`、`extensions.plugin_not_found`、`extensions.mcp_name_conflict`；`mcp.upsert` 只有按名更新一种语义，`mcp_name_conflict` 当前不可达。

## 边界

插件契约与 API 已就位，当前界面只有技能与 MCP 两页；技能安装命令 `extensions.installSkillFromFolder` / `extensions.installSkillFromZip` 仍登记，供快捷键页绑定并在装配层用系统对话框取路径。
