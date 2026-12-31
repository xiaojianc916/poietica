import { errorMessageOf } from '@poietica/foundation'
import { SettingsContent, SettingsGroup, SettingsPage, SettingsRow, SettingsSelect, TextField } from '@poietica/ui/controls'
import { effect, type JSX, signal, Text, token, View } from 'nsh'
import { FileDialog } from 'nsh/desktop'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Switch,
} from 'nsh-ui'

export interface PluginView {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly enabled: boolean
  readonly source: string
}

export interface MarketplacePluginView {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly installed: boolean
}

export interface PluginMarketplaceView {
  readonly name: string
  readonly sourceType: 'github' | 'git' | 'url' | 'local'
  readonly sourceUri: string
  readonly updatedAt: string
}

export type HostPluginStatusView =
  | 'installed'
  | 'disabled'
  | 'starting'
  | 'active'
  | 'reloading'
  | 'degraded'
  | 'failed'

export interface HostPluginView {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly apiVersion: number
  readonly description: string
  readonly publisher: string
  readonly enabled: boolean
  readonly status: HostPluginStatusView
  readonly tools: readonly string[]
  readonly commands: readonly string[]
  readonly events: readonly string[]
  readonly hasSettings: boolean
  readonly source: string
  readonly error: string | null
}

export interface HostSettingsField {
  readonly key: string
  readonly label: string
  readonly kind: 'text' | 'number' | 'switch' | 'select'
  readonly required: boolean
  readonly description: string | null
  readonly options: readonly { readonly value: string; readonly label: string }[]
}

export interface HostSettingsView {
  readonly pluginId: string
  readonly name: string
  readonly fields: readonly HostSettingsField[]
}

export interface PluginsCore {
  request<T>(method: string, params?: unknown): Promise<T>
  on?(method: string, listener: (params: unknown) => void): () => void
}

const SOURCE_TYPE_LABEL: Readonly<Record<PluginMarketplaceView['sourceType'], string>> = {
  github: 'GitHub',
  git: 'Git',
  url: '链接',
  local: '本地目录',
}

const HOST_STATUS_LABEL: Readonly<Record<HostPluginStatusView, string>> = {
  installed: '已安装',
  disabled: '已停用',
  starting: '启动中',
  active: '已启用；新会话可用',
  reloading: '重新加载中',
  degraded: '已降级',
  failed: '加载失败',
}

export class PluginsSession {
  readonly plugins = signal<readonly PluginView[] | null>(null)
  readonly hostPlugins = signal<readonly HostPluginView[] | null>(null)
  readonly marketplaces = signal<readonly PluginMarketplaceView[] | null>(null)
  readonly entries = signal<readonly MarketplacePluginView[] | null>(null)
  readonly hostSettings = signal<HostSettingsView | null>(null)
  readonly hostSettingsValues = signal<Readonly<Record<string, string | boolean>>>({})
  readonly hostSettingsError = signal<string | null>(null)
  readonly failure = signal<string | null>(null)
  readonly busy = signal(false)
  readonly #core: PluginsCore
  readonly #unsubscribes: (() => void)[] = []
  #closed = false

  constructor(core: PluginsCore) {
    this.#core = core
    if (core.on !== undefined) {
      this.#unsubscribes.push(core.on('plugins.changed', () => void this.load()))
      this.#unsubscribes.push(core.on('hostPlugins.changed', () => void this.load()))
    }
  }

  dispose(): void {
    this.#closed = true
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
  }

  async load(): Promise<void> {
    try {
      const [plugins, hostPlugins, marketplaces, entries] = await Promise.all([
        this.#core.request<{ plugins: readonly PluginView[] }>('plugins.list'),
        this.#core.request<{ plugins: readonly HostPluginView[] }>('hostPlugins.list'),
        this.#core.request<{ marketplaces: readonly PluginMarketplaceView[] }>('plugins.marketplaces'),
        this.#core.request<{ entries: readonly MarketplacePluginView[] }>('plugins.marketplace', { query: null }),
      ])
      if (this.#closed) return
      this.plugins.set(plugins.plugins)
      this.hostPlugins.set(hostPlugins.plugins)
      this.marketplaces.set(marketplaces.marketplaces)
      this.entries.set(entries.entries)
      this.failure.set(null)
    } catch (error) {
      if (!this.#closed) this.failure.set(errorMessageOf(error))
    }
  }

  async setEnabled(plugin: PluginView, enabled: boolean): Promise<void> {
    await this.#mutate('plugins.setEnabled', { pluginId: plugin.id, enabled })
  }

  async install(entry: MarketplacePluginView): Promise<void> {
    await this.#mutate('plugins.install', { pluginId: entry.id })
  }

  async uninstall(plugin: PluginView): Promise<void> {
    await this.#mutate('plugins.uninstall', { pluginId: plugin.id })
  }

  async addMarketplace(source: string): Promise<boolean> {
    return this.#mutate('plugins.addMarketplace', { source })
  }

  async refreshMarketplace(name: string): Promise<void> {
    await this.#mutate('plugins.refreshMarketplace', { name })
  }

  async installHost(source: string): Promise<boolean> {
    return this.#mutate('hostPlugins.install', { source })
  }

  async setHostEnabled(plugin: HostPluginView, enabled: boolean): Promise<void> {
    await this.#mutate('hostPlugins.setEnabled', { pluginId: plugin.id, enabled })
  }

  async reloadHost(plugin: HostPluginView): Promise<void> {
    await this.#mutate('hostPlugins.reload', { pluginId: plugin.id })
  }

  async openHostSettings(plugin: HostPluginView): Promise<void> {
    try {
      const view = await this.#core.request<{
        settings: Readonly<Record<string, unknown>>
        fields: readonly HostSettingsField[]
      }>('hostPlugins.settings', { pluginId: plugin.id })
      if (this.#closed) return
      this.hostSettingsValues.set(initialSettingsValues(view.fields, view.settings))
      this.hostSettingsError.set(null)
      this.hostSettings.set({ pluginId: plugin.id, name: plugin.name, fields: view.fields })
    } catch (error) {
      if (!this.#closed) this.failure.set(errorMessageOf(error))
    }
  }

  setHostSettingsField(key: string, value: string | boolean): void {
    this.hostSettingsValues.set({ ...this.hostSettingsValues(), [key]: value })
  }

  closeHostSettings(): void {
    this.hostSettings.set(null)
    this.hostSettingsValues.set({})
    this.hostSettingsError.set(null)
  }

  async saveHostSettings(): Promise<void> {
    const view = this.hostSettings()
    if (view === null) return
    const result = settingsPayloadOf(view.fields, this.hostSettingsValues())
    if (!result.ok) {
      this.hostSettingsError.set(result.message)
      return
    }
    this.busy.set(true)
    try {
      await this.#core.request('hostPlugins.setSettings', { pluginId: view.pluginId, settings: result.payload })
      await this.load()
      this.closeHostSettings()
    } catch (error) {
      if (!this.#closed) this.hostSettingsError.set(errorMessageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async uninstallHost(plugin: HostPluginView): Promise<void> {
    await this.#mutate('hostPlugins.uninstall', { pluginId: plugin.id })
  }

  async #mutate(method: string, params: unknown): Promise<boolean> {
    this.busy.set(true)
    try {
      await this.#core.request(method, params)
      await this.load()
      return true
    } catch (error) {
      if (!this.#closed) this.failure.set(errorMessageOf(error))
      return false
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }
}

export function PluginsPage(props: { readonly session: PluginsSession }) {
  const session = props.session
  const query = signal('')
  const marketQuery = signal('')
  const source = signal('')
  const uninstalling = signal<PluginView | null>(null)
  const installing = signal<MarketplacePluginView | null>(null)
  const hostInstalling = signal<string | null>(null)
  const hostUninstalling = signal<HostPluginView | null>(null)

  effect(() => {
    void session.load()
  })

  const plugins = () => session.plugins() ?? []
  const needle = () => query().trim().toLowerCase()
  const shown = () => plugins().filter((plugin) => needle() === '' || plugin.name.toLowerCase().includes(needle()))
  const marketNeedle = () => marketQuery().trim().toLowerCase()
  const entries = () =>
    (session.entries() ?? []).filter(
      (entry) => marketNeedle() === '' || entry.name.toLowerCase().includes(marketNeedle()),
    )
  const hostShown = () =>
    (session.hostPlugins() ?? []).filter(
      (plugin) => needle() === '' || plugin.name.toLowerCase().includes(needle()),
    )

  return (
    <SettingsContent testID="settings-plugins" title="插件">
      <SettingsPage>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
            {`OMP 插件 ${String(plugins().length)}`}
          </Text>
          <View style={{ flex: 1, minWidth: 0 }}>
            <TextField
              testID="plugins-search"
              value={query()}
              placeholder="过滤已装的插件"
              onChange={({ value }) => query.set(value)}
            />
          </View>
          <Button variant="secondary" size="sm" testID="plugins-refresh" onPress={() => void session.load()}>
            刷新
          </Button>
        </View>

        <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
          启停、安装与卸载写入用户范围的插件目录，列表里的来源是安装路径。改动对之后新建的会话生效，正在运行的会话继续使用已加载的插件。
        </Text>

        {session.failure() === null ? null : (
          <Text role="alert" style={{ fontSize: 12, lineHeight: 17.4, color: token('destructive') }}>
            {session.failure()}
          </Text>
        )}

        <SettingsGroup title="已安装">
          <InstalledRows
            loaded={() => session.plugins() !== null}
            shown={shown}
            filtered={() => needle() !== ''}
            busy={() => session.busy()}
            onToggle={(plugin, enabled) => void session.setEnabled(plugin, enabled)}
            onUninstall={(plugin) => uninstalling.set(plugin)}
          />
        </SettingsGroup>

        <SettingsGroup title="插件市场">
          <MarketplaceRows
            loaded={() => session.marketplaces() !== null}
            marketplaces={() => session.marketplaces() ?? []}
            busy={() => session.busy()}
            onRefresh={(name) => void session.refreshMarketplace(name)}
          />
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingVertical: 11,
              paddingHorizontal: 14,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField
                testID="plugins-marketplace-source"
                value={source()}
                placeholder="GitHub 仓库、Git 地址或本地目录"
                onChange={({ value }) => source.set(value)}
              />
            </View>
            <Button
              variant="secondary"
              size="sm"
              testID="plugins-marketplace-add"
              disabled={source().trim() === '' || session.busy()}
              onPress={() => {
                const target = source().trim()
                if (target === '') return
                void session.addMarketplace(target).then((added) => {
                  if (added) source.set('')
                })
              }}
            >
              添加市场
            </Button>
          </View>
        </SettingsGroup>

        <SettingsGroup title="市场插件">
          <View style={{ paddingVertical: 11, paddingHorizontal: 14 }}>
            <TextField
              testID="plugins-marketplace-search"
              value={marketQuery()}
              placeholder="按名称过滤市场插件"
              onChange={({ value }) => marketQuery.set(value)}
            />
          </View>
          <MarketRows
            loaded={() => session.entries() !== null}
            shown={entries}
            hasMarketplaces={() => (session.marketplaces() ?? []).length > 0}
            filtered={() => marketNeedle() !== ''}
            busy={() => session.busy()}
            onInstall={(entry) => installing.set(entry)}
          />
        </SettingsGroup>

        <SettingsGroup title="Host 插件">
          <HostRows
            loaded={() => session.hostPlugins() !== null}
            shown={hostShown}
            filtered={() => needle() !== ''}
            busy={() => session.busy()}
            onToggle={(plugin, enabled) => void session.setHostEnabled(plugin, enabled)}
            onReload={(plugin) => void session.reloadHost(plugin)}
            onSettings={(plugin) => void session.openHostSettings(plugin)}
            onUninstall={(plugin) => hostUninstalling.set(plugin)}
          />
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingVertical: 11,
              paddingHorizontal: 14,
            }}
          >
            <Text style={{ flexShrink: 1, fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>
              Host 插件在独立进程中运行，启用后其工具注册到会话，停用立即拒绝新调用。选同一 id 的更高版本目录即为更新，新版本启动失败时继续使用旧版本。
            </Text>
            <Button
              variant="secondary"
              size="sm"
              testID="host-plugins-install"
              disabled={session.busy()}
              onPress={() => {
                void FileDialog.openFolder({ title: '选择 Host 插件目录' }).then((dir) => {
                  if (dir !== null) hostInstalling.set(dir)
                })
              }}
            >
              安装或更新本地插件
            </Button>
          </View>
        </SettingsGroup>
      </SettingsPage>

      <AlertDialog
        open={uninstalling() !== null}
        onOpenChange={({ open, reason }) => {
          if (!open && reason !== 'select') uninstalling.set(null)
        }}
      >
        <AlertDialogContent testID="plugins-uninstall-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{`卸载 ${uninstalling()?.name ?? ''}？`}</AlertDialogTitle>
            <AlertDialogDescription>
              删除安装目录与注册记录。正在运行的会话保持当前已加载的插件，之后新建的会话不再加载它。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => uninstalling.set(null)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              variant="destructive"
              onPress={() => {
                const plugin = uninstalling()
                uninstalling.set(null)
                if (plugin !== null) void session.uninstall(plugin)
              }}
            >
              卸载
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={installing() !== null}
        onOpenChange={({ open, reason }) => {
          if (!open && reason !== 'select') installing.set(null)
        }}
      >
        <AlertDialogContent testID="plugins-install-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{`安装 ${installing()?.name ?? ''}？`}</AlertDialogTitle>
            <AlertDialogDescription>
              {`来源 ${installing()?.id ?? ''}，安装到用户范围的插件目录。插件代码与代理进程同权限运行，只安装你信任的来源。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => installing.set(null)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              onPress={() => {
                const entry = installing()
                installing.set(null)
                if (entry !== null) void session.install(entry)
              }}
            >
              安装
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={hostUninstalling() !== null}
        onOpenChange={({ open, reason }) => {
          if (!open && reason !== 'select') hostUninstalling.set(null)
        }}
      >
        <AlertDialogContent testID="host-plugins-uninstall-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{`卸载 ${hostUninstalling()?.name ?? ''}？`}</AlertDialogTitle>
            <AlertDialogDescription>
              先停插件进程，再删除安装目录与注册记录；插件数据保留。停止后旧会话对它的工具调用会被拒绝。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => hostUninstalling.set(null)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              variant="destructive"
              onPress={() => {
                const plugin = hostUninstalling()
                hostUninstalling.set(null)
                if (plugin !== null) void session.uninstallHost(plugin)
              }}
            >
              卸载
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={hostInstalling() !== null}
        onOpenChange={({ open, reason }) => {
          if (!open && reason !== 'select') hostInstalling.set(null)
        }}
      >
        <AlertDialogContent testID="host-plugins-install-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{`安装或更新 ${hostInstalling()?.split(/[\\/]/).pop() ?? ''}？`}</AlertDialogTitle>
            <AlertDialogDescription>
              只复制目录中的文件，不执行安装脚本；新装默认停用，更新已启用的插件会在新版本就绪后切换，失败保留旧版本。Host 插件代码以当前用户权限运行，可读取工作区文件，只安装你信任的来源。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => hostInstalling.set(null)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              onPress={() => {
                const source = hostInstalling()
                hostInstalling.set(null)
                if (source !== null) void session.installHost(source)
              }}
            >
              安装
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {session.hostSettings() === null ? null : (
        <Dialog
          open
          accessibilityLabel={`${session.hostSettings()?.name ?? ''} 设置`}
          onOpenChange={(event) => {
            if (!event.open) session.closeHostSettings()
          }}
        >
          <DialogContent testID="host-plugins-settings-dialog" closeButton>
            <DialogHeader>
              <DialogTitle>{`${session.hostSettings()?.name ?? ''} 设置`}</DialogTitle>
              <DialogDescription>设置按插件命名空间保存；保存后启用中的插件按新设置重启，失败时旧设置继续生效。</DialogDescription>
            </DialogHeader>
            <View style={{ gap: 10 }}>
              <Each of={session.hostSettings()?.fields ?? []} key={(field) => field.key}>
                {(field) => (
                  <Field label={field().required ? `${field().label}（必填）` : field().label}>
                    {field().kind === 'switch' ? (
                      <Switch
                        size="sm"
                        checked={session.hostSettingsValues()[field().key] === true}
                        accessibilityLabel={field().label}
                        onChange={({ checked }) => session.setHostSettingsField(field().key, checked)}
                      />
                    ) : field().kind === 'select' ? (
                      <SettingsSelect
                        value={String(session.hostSettingsValues()[field().key] ?? '')}
                        options={field().options}
                        accessibilityLabel={field().label}
                        onChange={({ value }) => session.setHostSettingsField(field().key, value)}
                      />
                    ) : (
                      <TextField
                        testID={`host-plugins-settings-field-${field().key}`}
                        value={String(session.hostSettingsValues()[field().key] ?? '')}
                        onChange={({ value }) => session.setHostSettingsField(field().key, value)}
                      />
                    )}
                  </Field>
                )}
              </Each>
              {session.hostSettingsError() === null ? null : (
                <Text role="alert" style={{ fontSize: 12, lineHeight: 17.4, color: token('destructive') }}>
                  {session.hostSettingsError()}
                </Text>
              )}
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                <Button
                  variant="ghost"
                  size="sm"
                  testID="host-plugins-settings-cancel"
                  onPress={() => session.closeHostSettings()}
                >
                  取消
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  testID="host-plugins-settings-save"
                  disabled={
                    session.busy() ||
                    !settingsFormReady(session.hostSettings()?.fields ?? [], session.hostSettingsValues())
                  }
                  onPress={() => void session.saveHostSettings()}
                >
                  保存
                </Button>
              </View>
            </View>
          </DialogContent>
        </Dialog>
      )}
    </SettingsContent>
  )
}

function InstalledRows(props: {
  readonly loaded: () => boolean
  readonly shown: () => readonly PluginView[]
  readonly filtered: () => boolean
  readonly busy: () => boolean
  readonly onToggle: (plugin: PluginView, enabled: boolean) => void
  readonly onUninstall: (plugin: PluginView) => void
}) {
  if (!props.loaded()) return <PlaceholderRow text="正在读取插件…" />
  if (props.shown().length === 0) {
    return <PlaceholderRow text={props.filtered() ? '没有匹配的插件' : '尚未安装 OMP 插件'} />
  }
  return (
    <Each of={props.shown()} key={(plugin) => plugin.id}>
        {(plugin) => (
          <SettingsRow
            label={plugin().name}
            description={`OMP · ${plugin().version === '' ? '未标注版本' : `v${plugin().version}`} · ${plugin().source}`}
            divided={props.shown().indexOf(plugin()) > 0}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Button variant="destructive" size="xs" disabled={props.busy()} onPress={() => props.onUninstall(plugin())}>
                卸载
              </Button>
              <Switch
                testID={`plugins-enabled-${plugin().id}`}
                size="sm"
                checked={plugin().enabled}
                disabled={props.busy()}
                accessibilityLabel={`启用 ${plugin().name}`}
                onChange={({ checked }) => props.onToggle(plugin(), checked)}
              />
            </View>
          </SettingsRow>
        )}
    </Each>
  )
}

function MarketplaceRows(props: {
  readonly loaded: () => boolean
  readonly marketplaces: () => readonly PluginMarketplaceView[]
  readonly busy: () => boolean
  readonly onRefresh: (name: string) => void
}) {
  if (!props.loaded()) return <PlaceholderRow text="正在读取插件市场…" />
  if (props.marketplaces().length === 0) return <PlaceholderRow text="尚未添加插件市场" />
  return (
    <Each of={props.marketplaces()} key={(marketplace) => marketplace.name}>
        {(marketplace) => (
          <SettingsRow
            label={marketplace().name}
            description={`${SOURCE_TYPE_LABEL[marketplace().sourceType]} · ${marketplace().sourceUri}`}
            divided={props.marketplaces().indexOf(marketplace()) > 0}
          >
            <Button
              variant="ghost"
              size="xs"
              disabled={props.busy()}
              onPress={() => props.onRefresh(marketplace().name)}
            >
              刷新目录
            </Button>
          </SettingsRow>
        )}
    </Each>
  )
}

function MarketRows(props: {
  readonly loaded: () => boolean
  readonly shown: () => readonly MarketplacePluginView[]
  readonly hasMarketplaces: () => boolean
  readonly filtered: () => boolean
  readonly busy: () => boolean
  readonly onInstall: (entry: MarketplacePluginView) => void
}) {
  if (!props.loaded()) return <PlaceholderRow text="正在读取市场插件…" />
  if (!props.hasMarketplaces()) return <PlaceholderRow text="添加插件市场后可浏览其中的插件" />
  if (props.shown().length === 0) {
    return <PlaceholderRow text={props.filtered() ? '没有匹配的市场插件' : '市场里暂无插件'} />
  }
  return (
    <Each of={props.shown()} key={(entry) => entry.id}>
        {(entry) => (
          <SettingsRow
            label={entry().name}
            description={`${entry().version === '' ? '未标注版本' : `v${entry().version}`} · ${entry().description}`}
            divided={props.shown().indexOf(entry()) > 0}
          >
            {entry().installed ? (
              <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>已安装</Text>
            ) : (
              <Button variant="secondary" size="xs" disabled={props.busy()} onPress={() => props.onInstall(entry())}>
                安装
              </Button>
            )}
          </SettingsRow>
        )}
    </Each>
  )
}

function HostRows(props: {
  readonly loaded: () => boolean
  readonly shown: () => readonly HostPluginView[]
  readonly filtered: () => boolean
  readonly busy: () => boolean
  readonly onToggle: (plugin: HostPluginView, enabled: boolean) => void
  readonly onReload: (plugin: HostPluginView) => void
  readonly onSettings: (plugin: HostPluginView) => void
  readonly onUninstall: (plugin: HostPluginView) => void
}) {
  if (!props.loaded()) return <PlaceholderRow text="正在读取 Host 插件…" />
  if (props.shown().length === 0) {
    return <PlaceholderRow text={props.filtered() ? '没有匹配的 Host 插件' : '尚未安装 Host 插件'} />
  }
  return (
    <Each of={props.shown()} key={(plugin) => plugin.id}>
      {(plugin) => (
        <SettingsRow
          label={plugin().name}
          description={`Host · v${plugin().version} · ${HOST_STATUS_LABEL[plugin().status]}${
            plugin().error === null ? '' : ` · ${plugin().error}`
          }`}
          divided={props.shown().indexOf(plugin()) > 0}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>
              {`工具 ${String(plugin().tools.length)}`}
            </Text>
            {plugin().hasSettings ? (
              <Button
                variant="ghost"
                size="xs"
                testID={`host-plugins-settings-${plugin().id}`}
                disabled={props.busy()}
                onPress={() => props.onSettings(plugin())}
              >
                设置
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="xs"
              testID={`host-plugins-reload-${plugin().id}`}
              disabled={props.busy() || !plugin().enabled}
              onPress={() => props.onReload(plugin())}
            >
              重新加载
            </Button>
            <Button
              variant="destructive"
              size="xs"
              disabled={props.busy()}
              onPress={() => props.onUninstall(plugin())}
            >
              卸载
            </Button>
            <Switch
              testID={`host-plugins-enabled-${plugin().id}`}
              size="sm"
              checked={plugin().enabled}
              disabled={props.busy()}
              accessibilityLabel={`启用 ${plugin().name}`}
              onChange={({ checked }) => props.onToggle(plugin(), checked)}
            />
          </View>
        </SettingsRow>
      )}
    </Each>
  )
}

function Field(props: { readonly label: string; readonly children: JSX.Element }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>{props.label}</Text>
      {props.children}
    </View>
  )
}

function PlaceholderRow(props: { readonly text: string }) {
  return (
    <View style={{ paddingVertical: 14, paddingHorizontal: 14 }}>
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>{props.text}</Text>
    </View>
  )
}

function initialSettingsValues(
  fields: readonly HostSettingsField[],
  settings: Readonly<Record<string, unknown>>,
): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {}
  for (const field of fields) {
    const value = settings[field.key]
    if (field.kind === 'switch') values[field.key] = value === true
    else values[field.key] = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  }
  return values
}

type SettingsPayloadResult =
  | { readonly ok: true; readonly payload: Record<string, string | number | boolean> }
  | { readonly ok: false; readonly message: string }

function settingsPayloadOf(
  fields: readonly HostSettingsField[],
  values: Readonly<Record<string, string | boolean>>,
): SettingsPayloadResult {
  const payload: Record<string, string | number | boolean> = {}
  for (const field of fields) {
    const value = values[field.key]
    if (field.kind === 'switch') {
      payload[field.key] = value === true
      continue
    }
    const text = typeof value === 'string' ? value.trim() : ''
    if (text === '') {
      if (field.required) return { ok: false, message: `缺少必填项：${field.label}` }
      continue
    }
    if (field.kind === 'number') {
      const parsed = Number(text)
      if (!Number.isFinite(parsed)) return { ok: false, message: `${field.label} 需要数字` }
      payload[field.key] = parsed
      continue
    }
    payload[field.key] = text
  }
  return { ok: true, payload }
}

function settingsFormReady(
  fields: readonly HostSettingsField[],
  values: Readonly<Record<string, string | boolean>>,
): boolean {
  return settingsPayloadOf(fields, values).ok
}
