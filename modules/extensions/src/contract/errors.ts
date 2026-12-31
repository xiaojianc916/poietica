import { defineErrors } from '@poietica/rpc/contract'

export const extensionsErrors = defineErrors('extensions', {
  skill_not_found: '技能不存在',
  skill_not_removable: '内置或工作区技能不能删除',
  invalid_skill_package: '目录或 zip 中没有 SKILL.md',
  plugin_not_found: '插件不存在',
  marketplace_not_found: '插件市场不存在',
  host_plugin_invalid_manifest: '插件清单无效',
  host_plugin_incompatible_api: '插件 API 版本不兼容',
  host_plugin_already_installed: '该版本插件已安装',
  host_plugin_not_found: 'Host 插件不存在',
  host_plugin_install_failed: '插件安装失败',
  host_plugin_registry_corrupt: 'Host 插件注册表损坏',
  host_plugin_load_failed: '插件加载失败',
  host_plugin_update_failed: '插件更新失败，继续使用旧版本',
  host_plugin_cancelled: '插件更新，调用已取消',
  host_plugin_timeout: '插件响应超时',
  host_plugin_crashed: '插件进程崩溃',
  host_plugin_unavailable: '插件不可用',
  host_plugin_disabled: '插件已停用',
  mcp_name_conflict: 'MCP 服务器名称已存在',
})
