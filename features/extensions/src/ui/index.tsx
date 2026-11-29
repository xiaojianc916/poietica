import { LoadingState } from '@poietica/design-system'
import { composerToolkitSources } from '@poietica/feature-composer/ui-api'
import { slashCommands } from '@poietica/feature-conversation/ui-api'
import {
  BannersToken,
  builtinPoints,
  createDeferredModule,
  type DeferredModule,
  defineUiFeature,
  NavigationToken,
  SETTINGS_GROUPS,
  useDeferredModule,
} from '@poietica/ui-kernel'
import { PackageOpen, Plug } from 'lucide-react'
import { createExtensionsApi, type ExtensionsApi } from './api'
import { createComposerToolkitSource } from './composer-toolkit'
import { SKILLS_SETTINGS_PAGE } from './skill-document-store'

/* 两个设置页只在设置里出现，按需加载：MCP 面板与技能名册 / 文档编辑器都不进首屏入口。 */
const loadMcpPage = () => import('./mcp-settings')
const loadSkillsPage = () => import('./skills-settings')
type SkillsPageModule = Awaited<ReturnType<typeof loadSkillsPage>>
type McpPageModule = Awaited<ReturnType<typeof loadMcpPage>>

/*
 * 页面组件直接读已取回的模块（`createDeferredModule`），不再让 `React.lazy` 在点击那一刻挂起再重试：
 * 实测首次打开技能 / MCP 的 ~340ms 正好是这一趟挂起重试（分块早已空闲预取到内存里也照旧），
 * 而模块到了之后挂载只要 ~20ms。冷路径（进设置时还没取回）先画一个加载态，取回后自动换页。
 */
function SkillsSettingsPageSlot({
  api,
  page,
}: {
  readonly api: ExtensionsApi
  readonly page: DeferredModule<SkillsPageModule>
}) {
  const module = useDeferredModule(page)
  return module === undefined ? <LoadingState label="正在打开技能…" /> : <module.SkillsSettingsPage api={api} />
}

function McpSettingsPageSlot({
  api,
  page,
}: {
  readonly api: ExtensionsApi
  readonly page: DeferredModule<McpPageModule>
}) {
  const module = useDeferredModule(page)
  return module === undefined ? <LoadingState label="正在打开 MCP…" /> : <module.McpSettingsPage api={api} />
}

export default defineUiFeature({
  id: 'extensions',
  /* conversation：输入框的工具名册（composerToolkitSources）；
   * platform：技能页的「从文件夹安装 / 从 zip 安装」走 dialog.pickFolder / dialog.pickFiles。 */
  dependsOn: ['conversation', 'platform'],
  setup(ctx) {
    const api = createExtensionsApi(ctx)
    const banners = ctx.services.get(BannersToken)
    const navigation = ctx.services.get(NavigationToken)

    /* 名册属于本功能，conversation 只画面板，所以往它的贡献点里放一台来源。两条通知各自刷新一格：skills.changed 清技能缓存，
     * mcp.statusChanged 整份替换 MCP；Core 重启后两边都清空重来。 */
    const composerToolkit = createComposerToolkitSource({ api, logger: ctx.logger })
    ctx.contribute(composerToolkitSources, composerToolkit)
    ctx.lifecycle.onDispose(api.skills.onChanged(() => composerToolkit.skillsChanged()).dispose)
    ctx.lifecycle.onDispose(api.mcp.onStatusChanged((rows) => composerToolkit.mcpChanged(rows)).dispose)
    ctx.lifecycle.onDispose(() => {
      composerToolkit.stop()
    })

    const reportPrefetchFailure = (cause: unknown): void => {
      ctx.logger.warn('settings page prefetch failed', { pages: 'extensions', error: cause })
    }

    const skillsPage = createDeferredModule(loadSkillsPage, { onFailure: reportPrefetchFailure })
    const mcpPage = createDeferredModule(loadMcpPage, { onFailure: reportPrefetchFailure })

    /* 首帧与 Core 就绪之后把两张页面的分块取回来：它们在设置里才出现，不该占首屏，也不该等点击那一刻才下载。 */
    const warmPages = (): void => {
      void skillsPage.load().catch(() => undefined)
      void mcpPage.load().catch(() => undefined)
    }
    ctx.lifecycle.onCoreReady(() => {
      composerToolkit.reset()
      /* 进程内的名册缓存可能来自上一个 Core：换代后一律作废，等下一次读重新问。 */
      api.invalidate()
      /* Core 就绪（首屏已画完）之后再把设置页分块取回：不占首屏，也不等点击那一刻。 */
      warmPages()
    })

    /* 设置一打开就预取两张页面的数据：切过去时首帧直接有内容，没有加载态闪烁。 */
    const warmSettings = (): void => {
      api.warm()
      warmPages()
    }
    ctx.lifecycle.onDispose(
      navigation.subscribe(() => {
        if (navigation.current().route.surface === 'workbench.settings') warmSettings()
      }),
    )
    if (navigation.current().route.surface === 'workbench.settings') warmSettings()

    ctx.contribute(builtinPoints.settingsPages, {
      id: SKILLS_SETTINGS_PAGE,
      group: SETTINGS_GROUPS.agent,
      order: 500,
      title: '技能',
      icon: PackageOpen,
      component: () => <SkillsSettingsPageSlot api={api} page={skillsPage} />,
    })

    ctx.contribute(builtinPoints.settingsPages, {
      id: 'extensions.mcp',
      group: SETTINGS_GROUPS.agent,
      order: 520,
      title: 'MCP',
      icon: Plug,
      component: () => <McpSettingsPageSlot api={api} page={mcpPage} />,
    })

    /* 输入框里的 `/mcp`、`/skills`：omp 的同名命令在终端里是子命令，GUI 里这两样都有自己的设置页 —— 命令就是「打开那一页」。 */
    const openPage = (page: string) => (): void => {
      navigation.navigate({ surface: 'workbench.settings', params: { page } })
    }
    ctx.contribute(slashCommands, {
      name: 'mcp',
      description: '打开 MCP 设置',
      order: 100,
      run: openPage('extensions.mcp'),
    })
    ctx.contribute(slashCommands, {
      name: 'skills',
      aliases: ['skill'],
      description: '打开技能设置',
      order: 110,
      run: openPage(SKILLS_SETTINGS_PAGE),
    })

    /* 技能页的「安装」菜单（skills-settings 的工具行）是这两个能力的正门；命令照旧登记，改键页可以给它们绑快捷键
     * （命令面板已删除，这里是它们唯一的可视入口）。 */
    const install = (kind: 'directory' | 'zip') => (): void => {
      void (async () => {
        const platform = api.platform()
        const path =
          kind === 'directory'
            ? (await platform.call('dialog.pickFolder', { title: '选择技能文件夹' })).path
            : ((
                await platform.call('dialog.pickFiles', {
                  filters: [{ name: '技能包', extensions: ['zip'] }],
                  multiple: false,
                })
              ).paths[0] ?? null)

        if (path === null) {
          return
        }

        try {
          await api.skills.install({ kind, path })
          banners.show({ severity: 'success', title: '技能已安装' })
        } catch (cause) {
          banners.error(cause, '技能安装失败')
        }
      })()
    }

    ctx.contribute(builtinPoints.commands, {
      id: 'extensions.installSkillFromFolder',
      title: '从文件夹安装技能',
      category: '技能',
      run: install('directory'),
    })
    ctx.contribute(builtinPoints.commands, {
      id: 'extensions.installSkillFromZip',
      title: '从 zip 安装技能',
      category: '技能',
      run: install('zip'),
    })
  },
})
