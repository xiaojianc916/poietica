import { InlineSpinner, LoadingState, SettingRow, SettingsGroup } from '@poietica/design-system'
import {
  builtinPoints,
  createDeferredModule,
  type DeferredModule,
  defineUiFeature,
  NavigationToken,
  SETTINGS_GROUPS,
  useDeferredModule,
} from '@poietica/ui-kernel'
import { Cpu } from 'lucide-react'
import { createModelsApi, type ModelsApi } from './api'
import './models-settings.css'
import { ModelsBanner, useUnconfiguredVisible } from './unconfigured-banner'

/*
 * 设置页与「模型角色」那一组只在设置里出现，按需加载：目录表、认证面板与设置页本体（legacy 逐字迁移的
 * models-settings）都不进首屏入口。入口页的未配置提示（entryNotices）随首帧渲染，保持静态。
 */
const loadModelRoles = () => import('./model-roles-group')
const loadModelsPage = () => import('./models-page')
type ModelRolesModule = Awaited<ReturnType<typeof loadModelRoles>>
type ModelsPageModule = Awaited<ReturnType<typeof loadModelsPage>>

/*
 * 两处都直接读已取回的模块，不走 `React.lazy`：lazy 首次激活的挂起 / 重试固定多出 ~300ms（分块已在内存里也一样）。
 * 没取回时角色组先占住同一块组，「模型」页先画一个加载态。
 */
function ModelRolesSlot({ api, page }: { readonly api: ModelsApi; readonly page: DeferredModule<ModelRolesModule> }) {
  const module = useDeferredModule(page)
  return module === undefined ? <ModelRolesPlaceholder /> : <module.ModelRolesGroup api={api} />
}

function ModelsPageSlot({ api, page }: { readonly api: ModelsApi; readonly page: DeferredModule<ModelsPageModule> }) {
  const module = useDeferredModule(page)
  return module === undefined ? <LoadingState label="正在打开模型…" /> : <module.ModelsPage api={api} />
}

/** 与角色组同形的占位：标题与「默认模型」那一行都在，等模块到时只换里面那一行。 */
function ModelRolesPlaceholder() {
  return (
    <SettingsGroup title="模型">
      <SettingRow description="新对话使用的模型" label="默认模型">
        <InlineSpinner />
      </SettingRow>
    </SettingsGroup>
  )
}

export default defineUiFeature({
  id: 'models',
  dependsOn: ['preferences'],
  setup(ctx) {
    const api = createModelsApi(ctx)
    const navigation = ctx.services.get(NavigationToken)
    const reportPrefetchFailure = (cause: unknown): void => {
      ctx.logger.warn('settings section prefetch failed', { section: 'models', error: cause })
    }
    const rolesPage = createDeferredModule(loadModelRoles, { onFailure: reportPrefetchFailure })
    const modelsPage = createDeferredModule(loadModelsPage, { onFailure: reportPrefetchFailure })

    /* 首帧与 Core 就绪之后把两块分块取回、把角色表与目录热好：设置一打开就该画得出来，不该等点击那一刻。
     * 进设置时再确认一遍（Core 就绪前就打开设置时也能用）。 */
    const warmSettings = (): void => {
      api.warm()
      void rolesPage.load().catch(() => undefined)
      void modelsPage.load().catch(() => undefined)
    }
    ctx.lifecycle.onDispose(
      navigation.subscribe(() => {
        if (navigation.current().route.surface === 'workbench.settings') warmSettings()
      }),
    )
    if (navigation.current().route.surface === 'workbench.settings') warmSettings()

    /* Core 换代：缓存可能来自上一个 Core，作废后重新问一次（分块与数据一起热回来）。 */
    ctx.lifecycle.onCoreReady(() => {
      api.invalidate()
      warmSettings()
    })

    ctx.contribute(builtinPoints.settingsPages, {
      id: 'models.catalog',
      group: SETTINGS_GROUPS.agent,
      order: 300,
      title: '模型',
      icon: Cpu,
      component: () => <ModelsPageSlot api={api} page={modelsPage} />,
    })

    /* 「模型角色」落在**通用页**里：omp 的 modelRoles（含标题用的 tiny）是模型目录的事实，所以这一组归 models 功能，而不是往 preferences 里塞一份模型知识。 */
    ctx.contribute(builtinPoints.settingsSections, {
      id: 'models.roles',
      order: 400,
      page: 'preferences.general',
      component: () => <ModelRolesSlot api={api} page={rolesPage} />,
    })

    /* 未配置提示：没有任何 configured 的服务商时显示 + 「去设置」。落点按产品负责人的要求放在**新对话界面的吉祥物上方**（不占独立一行），因此走
     * entryNotices —— 两条判据、文案、动作一字未变，只是画在哪里不同。 */
    ctx.contribute(builtinPoints.entryNotices, {
      id: 'models.unconfigured',
      order: 50,
      component: () => (
        <ModelsBanner
          api={api}
          onGoToSettings={() =>
            navigation.navigate({ surface: 'workbench.settings', params: { page: 'models.catalog' } })
          }
        />
      ),
      useVisible: () => useUnconfiguredVisible(api),
    })
  },
})
