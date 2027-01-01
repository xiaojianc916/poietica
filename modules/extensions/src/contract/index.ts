import { defineContract, defineMethod, defineNotification } from '@poietica/rpc/contract'
import {
  MarketplaceEntry,
  McpCatalogEntry,
  McpServerInfo,
  McpStatus,
  PluginInfo,
  PluginMarketplaceInfo,
  SkillInfo,
} from '@poietica/runtime/contract'
import { z } from 'zod'
import { HostPluginInfo, HostSettingsField, SkillInstallSource } from './entities'
import { extensionsErrors } from './errors'

export * from './entities'
export { extensionsErrors } from './errors'

const empty = z.object({})

export const extensionsContract = defineContract({
  id: 'extensions',
  namespaces: ['skills', 'mcp', 'plugins', 'hostPlugins'],
  methods: [
    defineMethod({
      name: 'skills.list',
      owner: 'core',
      params: z.object({ workspaceId: z.string().optional() }),
      result: z.object({ skills: z.array(SkillInfo) }),
      description: '列出技能（workspaceId 为 null 时按全局）',
    }),
    defineMethod({
      name: 'skills.setEnabled',
      owner: 'core',
      params: z.object({ skillId: z.string().min(1), enabled: z.boolean() }),
      result: empty,
      description: '启用/停用技能',
    }),
    defineMethod({
      name: 'skills.install',
      owner: 'core',
      params: z.object({ source: SkillInstallSource }),
      result: SkillInfo,
      timeoutMs: 300_000,
      description: '安装技能（目录或 zip）',
    }),
    defineMethod({
      name: 'skills.remove',
      owner: 'core',
      params: z.object({ skillId: z.string().min(1) }),
      result: empty,
      description: '删除技能（移到回收站）',
    }),
    defineMethod({
      name: 'skills.read',
      owner: 'core',
      params: z.object({ skillId: z.string().min(1) }),
      result: z.object({ markdown: z.string() }),
      description: '读技能的 SKILL.md',
    }),
    defineMethod({
      name: 'mcp.list',
      owner: 'core',
      params: empty,
      result: z.object({ servers: z.array(McpServerInfo) }),
      description: '列出 MCP 服务器',
    }),
    defineMethod({
      name: 'mcp.upsert',
      owner: 'core',
      params: McpServerInfo,
      result: empty,
      description: '新增或更新 MCP 服务器（新增时名字冲突 → mcp_name_conflict）',
    }),
    defineMethod({
      name: 'mcp.remove',
      owner: 'core',
      params: z.object({ name: z.string().min(1) }),
      result: empty,
      description: '删除 MCP 服务器',
    }),
    defineMethod({
      name: 'mcp.status',
      owner: 'core',
      params: empty,
      result: z.object({ servers: z.array(McpStatus) }),
      description: '查 MCP 服务器状态',
    }),
    defineMethod({
      name: 'mcp.catalog',
      owner: 'core',
      params: z.object({ query: z.string() }),
      result: z.object({ entries: z.array(McpCatalogEntry) }),
      description: '在在线目录里搜 MCP 服务器；Smithery 关停后 omp 暂无目录源，恒回空数组',
    }),
    defineMethod({
      name: 'plugins.list',
      owner: 'core',
      params: empty,
      result: z.object({ plugins: z.array(PluginInfo) }),
      description: '列出已安装插件',
    }),
    defineMethod({
      name: 'plugins.marketplace',
      owner: 'core',
      params: z.object({ query: z.string().nullable() }),
      result: z.object({ entries: z.array(MarketplaceEntry) }),
      description: '查 omp 市场',
    }),
    defineMethod({
      name: 'plugins.marketplaces',
      owner: 'core',
      params: empty,
      result: z.object({ marketplaces: z.array(PluginMarketplaceInfo) }),
      description: '列出已注册的插件市场',
    }),
    defineMethod({
      name: 'plugins.discover',
      owner: 'core',
      params: z.object({ refresh: z.boolean().optional() }),
      result: z.object({ entries: z.array(MarketplaceEntry) }),
      timeoutMs: 30_000,
      description: '按 npm 关键字自动发现 OMP 插件',
    }),
    defineMethod({
      name: 'plugins.addMarketplace',
      owner: 'core',
      params: z.object({ source: z.string().min(1) }),
      result: PluginMarketplaceInfo,
      timeoutMs: 300_000,
      description: '添加插件市场（GitHub 仓库、Git 地址或本地目录）',
    }),
    defineMethod({
      name: 'plugins.refreshMarketplace',
      owner: 'core',
      params: z.object({ name: z.string().min(1) }),
      result: PluginMarketplaceInfo,
      timeoutMs: 300_000,
      description: '刷新插件市场目录，名字不存在 → extensions.marketplace_not_found',
    }),
    defineMethod({
      name: 'plugins.install',
      owner: 'core',
      params: z.object({ pluginId: z.string().min(1) }),
      result: PluginInfo,
      timeoutMs: 300_000,
      description: '安装插件',
    }),
    defineMethod({
      name: 'plugins.uninstall',
      owner: 'core',
      params: z.object({ pluginId: z.string().min(1) }),
      result: empty,
      description: '卸载插件',
    }),
    defineMethod({
      name: 'plugins.setEnabled',
      owner: 'core',
      params: z.object({ pluginId: z.string().min(1), enabled: z.boolean() }),
      result: empty,
      description: '启用/停用插件',
    }),
    defineMethod({
      name: 'hostPlugins.list',
      owner: 'core',
      params: empty,
      result: z.object({ plugins: z.array(HostPluginInfo) }),
      description: '列出已安装的 Host 插件',
    }),
    defineMethod({
      name: 'hostPlugins.install',
      owner: 'core',
      params: z.object({ source: z.string().min(1) }),
      result: HostPluginInfo,
      timeoutMs: 120_000,
      description: '从本地目录安装或更新 Host 插件，只复制文件；已启用的插件先启动新版本，就绪后切换，失败保留旧版本',
    }),
    defineMethod({
      name: 'hostPlugins.settings',
      owner: 'core',
      params: z.object({ pluginId: z.string().min(1) }),
      result: z.object({
        settings: z.record(z.string(), z.unknown()),
        fields: z.array(HostSettingsField).readonly(),
      }),
      description: '读插件命名空间设置，并给出清单 settingsSchema 归一化后的表单字段',
    }),
    defineMethod({
      name: 'hostPlugins.setSettings',
      owner: 'core',
      params: z.object({ pluginId: z.string().min(1), settings: z.record(z.string(), z.unknown()) }),
      result: HostPluginInfo,
      timeoutMs: 60_000,
      description:
        '按 settingsSchema 校验并保存插件设置；已启用的插件按新设置重启，设置无效 → extensions.host_plugin_invalid_settings',
    }),
    defineMethod({
      name: 'hostPlugins.reload',
      owner: 'core',
      params: z.object({ pluginId: z.string().min(1) }),
      result: HostPluginInfo,
      timeoutMs: 60_000,
      description:
        '按已安装文件重启 Host 插件；新 Worker 就绪后切换，失败保留旧 Worker；插件未启用 → extensions.host_plugin_disabled',
    }),
    defineMethod({
      name: 'hostPlugins.uninstall',
      owner: 'core',
      params: z.object({ pluginId: z.string().min(1) }),
      result: empty,
      description: '卸载 Host 插件，删除程序文件并保留插件数据',
    }),
    defineMethod({
      name: 'hostPlugins.setEnabled',
      owner: 'core',
      params: z.object({ pluginId: z.string().min(1), enabled: z.boolean() }),
      result: empty,
      description: '启用/停用 Host 插件',
    }),
  ],
  notifications: [
    defineNotification({
      name: 'skills.changed',
      owner: 'core',
      params: empty,
      description: '技能列表变化',
    }),
    defineNotification({
      name: 'mcp.statusChanged',
      owner: 'core',
      params: z.object({ servers: z.array(McpStatus) }),
      description: 'MCP 状态变化',
    }),
    defineNotification({
      name: 'plugins.changed',
      owner: 'core',
      params: empty,
      description: '插件列表变化',
    }),
    defineNotification({
      name: 'hostPlugins.changed',
      owner: 'core',
      params: empty,
      description: 'Host 插件列表或启停状态变化',
    }),
  ],
  errors: extensionsErrors,
})
