import { defineCoreModule } from '@poietica/core-kernel'
import { submissionFailed, turnSettled } from '@poietica/domain-conversation/services'
import { platformContract } from '@poietica/domain-system/contract'
import { WorkspacesServiceToken } from '@poietica/domain-workspace/services'
import { AppError, isAppError, SystemErrorCode } from '@poietica/foundation'
import { extensionsContract, extensionsErrors } from '../contract'
import { hostWorkerLaunch } from './host/launch'
import { HostPluginManager } from './host/manager'
import { HostPluginService } from './host/service'

function translateInstallError(e: unknown): never {
  if (isAppError(e) && e.code === SystemErrorCode.invalidParams) {
    throw new AppError(extensionsErrors.invalid_skill_package, '目录或 zip 中没有 SKILL.md')
  }
  throw e
}

function translatePluginError(e: unknown): never {
  if (isAppError(e) && e.code === SystemErrorCode.notFound) {
    throw new AppError(extensionsErrors.plugin_not_found, '插件不存在')
  }
  throw e
}

function translateMarketplaceError(e: unknown): never {
  if (isAppError(e) && e.code === SystemErrorCode.notFound) {
    throw new AppError(extensionsErrors.marketplace_not_found, '插件市场不存在')
  }
  throw e
}

export default defineCoreModule({
  id: 'extensions',
  contract: extensionsContract,
  dependsOn: ['workspaces', 'conversation'],
  setup(ctx) {
    const { mcp: mcpPort, skills: skillsPort, plugins: pluginsPort } = ctx.agentRuntime
    const workspaces = ctx.services.get(WorkspacesServiceToken)
    const hostPlugins = new HostPluginManager({
      service: new HostPluginService({
        pluginsDir: ctx.layout.hostPluginsDir,
        registryFile: ctx.layout.hostPluginsRegistryFile,
        settingsFile: ctx.layout.hostPluginsSettingsFile,
        now: () => new Date(ctx.clock.now()).toISOString(),
      }),
      tools: ctx.agentTools,
      logger: ctx.logger,
      launch: hostWorkerLaunch,
    })
    ctx.lifecycle.onReady(() => hostPlugins.startEnabled(), 'degradable')
    ctx.lifecycle.onShutdown(() => hostPlugins.dispose())

    const emitSkillsChanged = (): void => {
      ctx.rpc.emit('skills.changed', {})
    }
    const emitPluginsChanged = (): void => {
      ctx.rpc.emit('plugins.changed', {})
    }

    ctx.disposables.add(
      mcpPort.onDidChangeStatus((statuses) => {
        ctx.rpc.emit('mcp.statusChanged', { servers: statuses })
      }),
    )

    ctx.disposables.add(
      ctx.events.on(turnSettled, (payload) => hostPlugins.publish('conversation.turnSettled', payload)),
    )
    ctx.disposables.add(
      ctx.events.on(submissionFailed, (payload) => hostPlugins.publish('conversation.submissionFailed', payload)),
    )

    ctx.rpc.handle('skills.list', async (p) => {
      const cwd = p.workspaceId === undefined ? null : workspaces.requireUsable(p.workspaceId).path
      const skills = await skillsPort.list(cwd)
      return { skills }
    })

    ctx.rpc.handle('skills.setEnabled', async (p) => {
      await skillsPort.setEnabled(p.skillId, p.enabled)
      emitSkillsChanged()
      return {}
    })

    ctx.rpc.handle('skills.install', async (p) => {
      const skill = await (
        p.source.kind === 'directory'
          ? skillsPort.installFromDirectory(p.source.path)
          : skillsPort.installFromZip(p.source.path)
      ).catch(translateInstallError)
      emitSkillsChanged()
      return skill
    })

    ctx.rpc.handle('skills.remove', async (p) => {
      const all = await skillsPort.list(null)
      const skill = all.find((s) => s.id === p.skillId)
      if (skill === undefined) {
        throw new AppError(extensionsErrors.skill_not_found, '技能不存在')
      }
      if (skill.source !== 'user') {
        throw new AppError(extensionsErrors.skill_not_removable, '内置或工作区技能不能删除')
      }
      await ctx.host.call(platformContract, 'shell.trashItem', { path: skill.path })
      await skillsPort.forget(p.skillId)
      emitSkillsChanged()
      return {}
    })

    ctx.rpc.handle('skills.read', async (p) => {
      return skillsPort.read(p.skillId)
    })

    ctx.rpc.handle('mcp.list', async () => {
      const servers = await mcpPort.list()
      return { servers }
    })

    ctx.rpc.handle('mcp.upsert', async (p) => {
      await mcpPort.upsert(p)
      return {}
    })

    ctx.rpc.handle('mcp.remove', async (p) => {
      await mcpPort.remove(p.name)
      return {}
    })

    ctx.rpc.handle('mcp.status', async () => {
      const statuses = await mcpPort.status()
      return { servers: statuses }
    })

    ctx.rpc.handle('mcp.catalog', async (p) => {
      const entries = await mcpPort.catalog(p.query)
      return { entries }
    })

    ctx.rpc.handle('plugins.list', async () => {
      const plugins = await pluginsPort.list()
      return { plugins }
    })

    ctx.rpc.handle('plugins.marketplace', async (p) => {
      const entries = await pluginsPort.marketplace(p.query)
      return { entries }
    })

    ctx.rpc.handle('plugins.marketplaces', async () => {
      const marketplaces = await pluginsPort.marketplaces()
      return { marketplaces }
    })

    ctx.rpc.handle('plugins.discover', async (p) => {
      const entries = await pluginsPort.discover(p.refresh ?? false)
      return { entries }
    })

    ctx.rpc.handle('plugins.addMarketplace', async (p) => {
      return pluginsPort.addMarketplace(p.source)
    })

    ctx.rpc.handle('plugins.refreshMarketplace', async (p) => {
      return pluginsPort.refreshMarketplace(p.name).catch(translateMarketplaceError)
    })

    ctx.rpc.handle('plugins.install', async (p) => {
      const plugin = await pluginsPort.install(p.pluginId)
      emitPluginsChanged()
      return plugin
    })

    ctx.rpc.handle('plugins.uninstall', async (p) => {
      await pluginsPort.uninstall(p.pluginId).catch(translatePluginError)
      emitPluginsChanged()
      return {}
    })

    ctx.rpc.handle('plugins.setEnabled', async (p) => {
      await pluginsPort.setEnabled(p.pluginId, p.enabled).catch(translatePluginError)
      emitPluginsChanged()
      return {}
    })

    ctx.rpc.handle('hostPlugins.list', async () => {
      const plugins = await hostPlugins.list()
      return { plugins }
    })

    ctx.rpc.handle('hostPlugins.install', async (p) => {
      const plugin = await hostPlugins.install(p.source)
      ctx.rpc.emit('hostPlugins.changed', {})
      return plugin
    })

    ctx.rpc.handle('hostPlugins.settings', async (p) => {
      return hostPlugins.settings(p.pluginId)
    })

    ctx.rpc.handle('hostPlugins.setSettings', async (p) => {
      const plugin = await hostPlugins.setSettings(p.pluginId, p.settings)
      ctx.rpc.emit('hostPlugins.changed', {})
      return plugin
    })

    ctx.rpc.handle('hostPlugins.reload', async (p) => {
      const plugin = await hostPlugins.reload(p.pluginId)
      ctx.rpc.emit('hostPlugins.changed', {})
      return plugin
    })

    ctx.rpc.handle('hostPlugins.uninstall', async (p) => {
      await hostPlugins.uninstall(p.pluginId)
      ctx.rpc.emit('hostPlugins.changed', {})
      return {}
    })

    ctx.rpc.handle('hostPlugins.setEnabled', async (p) => {
      await hostPlugins.setEnabled(p.pluginId, p.enabled)
      ctx.rpc.emit('hostPlugins.changed', {})
      return {}
    })
  },
})
