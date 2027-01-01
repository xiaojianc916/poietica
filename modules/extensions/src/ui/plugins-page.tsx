import { errorMessageOf } from '@poietica/foundation'
import { hairline, Icon, type IconName, SettingsSelect, TextField } from '@poietica/ui/controls'
import { effect, type JSX, List, Scroll, signal, Text, token, View } from 'nsh'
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
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuItem,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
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
  'installed' | 'disabled' | 'starting' | 'active' | 'reloading' | 'degraded' | 'failed'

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

const HOST_STATUS_SHORT: Readonly<Record<HostPluginStatusView, string>> = {
  installed: '已安装',
  disabled: '已停用',
  starting: '启动中',
  active: '已启用',
  reloading: '重新加载中',
  degraded: '已降级',
  failed: '加载失败',
}

const HOST_STATUS_TONE: Readonly<Record<HostPluginStatusView, 'secondary' | 'success' | 'warning' | 'destructive'>> = {
  installed: 'secondary',
  disabled: 'secondary',
  starting: 'warning',
  active: 'success',
  reloading: 'warning',
  degraded: 'warning',
  failed: 'destructive',
}

const GLYPH_ICONS: readonly IconName[] = [
  'Package',
  'Layers',
  'Component',
  'Plug',
  'Sparkles',
  'Code',
  'Sliders',
  'ShieldCheck',
  'Globe',
  'Zap',
]

const GLYPH_COLORS = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6'] as const

type PluginsTab = 'market' | 'installed'

type PluginSelection =
  | { readonly kind: 'market'; readonly id: string }
  | { readonly kind: 'discovered'; readonly id: string }
  | { readonly kind: 'omp'; readonly id: string }
  | { readonly kind: 'host'; readonly id: string }

interface InstalledEntry {
  readonly kind: 'omp' | 'host'
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly source: string
  readonly enabled: boolean
  readonly status: HostPluginStatusView | null
  readonly omp: PluginView | null
  readonly host: HostPluginView | null
}

function glyphHashOf(name: string): number {
  let hash = 0
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0
  }
  return hash
}

function marketplaceOf(entryId: string): string {
  const at = entryId.lastIndexOf('@')
  return at < 0 ? '' : entryId.slice(at + 1)
}

function matchesQuery(values: readonly string[], needle: string): boolean {
  return needle === '' || values.some((value) => value.toLowerCase().includes(needle))
}

function selectionExists(session: PluginsSession, current: PluginSelection): boolean {
  if (current.kind === 'market') return (session.entries() ?? []).some((entry) => entry.id === current.id)
  if (current.kind === 'discovered') return (session.discovered() ?? []).some((entry) => entry.id === current.id)
  if (current.kind === 'omp') return (session.plugins() ?? []).some((plugin) => plugin.id === current.id)
  return (session.hostPlugins() ?? []).some((plugin) => plugin.id === current.id)
}

function sourceFromDropUri(uri: string): string | null {
  if (!uri.startsWith('file:')) return uri === '' ? null : uri
  let value = uri.slice('file:'.length)
  try {
    value = decodeURIComponent(value)
  } catch {}
  if (/^\/[A-Za-z]:/.test(value)) value = value.slice(1)
  return value === '' ? null : value
}

function hostIssueOf(status: HostPluginStatusView | null): HostPluginStatusView | null {
  if (status === 'starting' || status === 'reloading' || status === 'degraded' || status === 'failed') return status
  return null
}

export class PluginsSession {
  readonly plugins = signal<readonly PluginView[] | null>(null)
  readonly hostPlugins = signal<readonly HostPluginView[] | null>(null)
  readonly marketplaces = signal<readonly PluginMarketplaceView[] | null>(null)
  readonly entries = signal<readonly MarketplacePluginView[] | null>(null)
  readonly discovered = signal<readonly MarketplacePluginView[] | null>(null)
  readonly hostSettings = signal<HostSettingsView | null>(null)
  readonly hostSettingsValues = signal<Readonly<Record<string, string | boolean>>>({})
  readonly hostSettingsError = signal<string | null>(null)
  readonly failure = signal<string | null>(null)
  readonly busy = signal(false)
  readonly #core: PluginsCore
  readonly #unsubscribes: (() => void)[] = []
  #loadSequence = 0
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
    const sequence = ++this.#loadSequence
    const failures: string[] = []
    const current = (): boolean => !this.#closed && sequence === this.#loadSequence
    const report = (): void => {
      this.failure.set(failures.length === 0 ? null : [...new Set(failures)].join('；'))
    }
    const run = <T,>(request: Promise<T>, apply: (value: T) => void): Promise<void> =>
      request.then(
        (value) => {
          if (!current()) return
          apply(value)
          report()
        },
        (error: unknown) => {
          if (!current()) return
          failures.push(errorMessageOf(error))
          report()
        },
      )
    await Promise.all([
      run(this.#core.request<{ plugins: readonly PluginView[] }>('plugins.list'), (value) => {
        this.plugins.set(value.plugins)
      }),
      run(this.#core.request<{ plugins: readonly HostPluginView[] }>('hostPlugins.list'), (value) => {
        this.hostPlugins.set(value.plugins)
      }),
      run(this.#core.request<{ marketplaces: readonly PluginMarketplaceView[] }>('plugins.marketplaces'), (value) => {
        this.marketplaces.set(value.marketplaces)
      }),
      run(
        this.#core.request<{ entries: readonly MarketplacePluginView[] }>('plugins.marketplace', { query: null }),
        (value) => {
          this.entries.set(value.entries)
        },
      ),
      run(this.#core.request<{ entries: readonly MarketplacePluginView[] }>('plugins.discover', {}), (value) => {
        this.discovered.set(value.entries)
      }),
    ])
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

  async refreshDiscovery(): Promise<void> {
    await this.#mutate('plugins.discover', { refresh: true })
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
  const tab = signal<PluginsTab>('market')
  const query = signal('')
  const selected = signal<PluginSelection | null>(null)
  const addingMarketplace = signal(false)
  const marketplaceSource = signal('')
  const marketplaceRiskAccepted = signal(false)
  const marketplaceDragOver = signal(false)
  const uninstalling = signal<PluginView | null>(null)
  const installing = signal<MarketplacePluginView | null>(null)
  const hostInstalling = signal<string | null>(null)
  const hostUninstalling = signal<HostPluginView | null>(null)

  effect(() => {
    void session.load()
  })

  effect(() => {
    const current = selected()
    if (current !== null && !selectionExists(session, current)) selected.set(null)
  })

  const submitMarketplace = (): void => {
    const target = marketplaceSource().trim()
    if (target === '' || !marketplaceRiskAccepted() || session.busy()) return
    void session.addMarketplace(target).then((added) => {
      if (!added) return
      marketplaceSource.set('')
      marketplaceRiskAccepted.set(false)
      marketplaceDragOver.set(false)
      addingMarketplace.set(false)
    })
  }

  const pickMarketplaceFolder = (): void => {
    void FileDialog.openFolder({ title: '选择插件市场目录' }).then((dir) => {
      if (dir !== null) marketplaceSource.set(dir)
    })
  }

  const closeMarketplaceDialog = (): void => {
    addingMarketplace.set(false)
    marketplaceSource.set('')
    marketplaceRiskAccepted.set(false)
    marketplaceDragOver.set(false)
  }

  const pickHostFolder = (): void => {
    void FileDialog.openFolder({ title: '选择 Host 插件目录' }).then((dir) => {
      if (dir !== null) hostInstalling.set(dir)
    })
  }

  return (
    <View testID="plugins-page" style={{ flex: 1, minHeight: 0, backgroundColor: token('background') }}>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            width: '100%',
            maxWidth: 768,
            alignSelf: 'center',
            paddingTop: 40,
            paddingHorizontal: 32,
            paddingBottom: 64,
          }}
        >
          <If
            when={selected()}
            else={
              <PluginBrowser
                session={session}
                tab={tab}
                query={query}
                onTab={(next) => {
                  tab.set(next)
                  query.set('')
                }}
                onQuery={(value) => query.set(value)}
                onOpen={(next) => selected.set(next)}
                onInstall={(entry) => installing.set(entry)}
                onAddMarketplace={() => addingMarketplace.set(true)}
                onInstallLocal={pickHostFolder}
              />
            }
          >
            {(selection) => (
              <PluginDetail
                session={session}
                selection={selection}
                onBack={() => selected.set(null)}
                onInstall={(entry) => installing.set(entry)}
                onUninstallOmp={(plugin) => uninstalling.set(plugin)}
                onUninstallHost={(plugin) => hostUninstalling.set(plugin)}
                onReloadHost={(plugin) => void session.reloadHost(plugin)}
                onSettingsHost={(plugin) => void session.openHostSettings(plugin)}
              />
            )}
          </If>
        </View>
      </Scroll>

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
              只复制目录中的文件，不执行安装脚本；新装默认停用，更新已启用的插件会在新版本就绪后切换，失败保留旧版本。Host
              插件代码以当前用户权限运行，可读取工作区文件，只安装你信任的来源。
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

      <AddMarketplaceDialog
        open={addingMarketplace}
        source={marketplaceSource}
        riskAccepted={marketplaceRiskAccepted}
        dragOver={marketplaceDragOver}
        busy={session.busy}
        failure={session.failure}
        onSource={(value) => marketplaceSource.set(value)}
        onRisk={(checked) => marketplaceRiskAccepted.set(checked)}
        onDragOver={(over) => marketplaceDragOver.set(over)}
        onSubmit={submitMarketplace}
        onPickFolder={pickMarketplaceFolder}
        onClose={closeMarketplaceDialog}
      />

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
              <DialogDescription>
                设置按插件命名空间保存；保存后启用中的插件按新设置重启，失败时旧设置继续生效。
              </DialogDescription>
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
                        accessibilityLabel={field().label}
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
    </View>
  )
}

function AddMarketplaceDialog(props: {
  readonly open: () => boolean
  readonly source: () => string
  readonly riskAccepted: () => boolean
  readonly dragOver: () => boolean
  readonly busy: () => boolean
  readonly failure: () => string | null
  readonly onSource: (value: string) => void
  readonly onRisk: (checked: boolean) => void
  readonly onDragOver: (over: boolean) => void
  readonly onSubmit: () => void
  readonly onPickFolder: () => void
  readonly onClose: () => void
}) {
  return (
    <Dialog
      open={props.open()}
      accessibilityLabel="添加插件市场"
      onOpenChange={(event) => {
        if (!event.open) props.onClose()
      }}
    >
      <DialogContent testID="plugins-add-marketplace-dialog" closeButton style={{ width: 480, maxWidth: '100%' }}>
        <DialogHeader>
          <DialogTitle>添加插件市场</DialogTitle>
        </DialogHeader>
        <View
          style={{ gap: 12 }}
          onFileDragEnter={() => props.onDragOver(true)}
          onFileDragLeave={() => props.onDragOver(false)}
          onFileDrop={(event) => {
            props.onDragOver(false)
            const uri = event.uris.find((item) => item.startsWith('file:')) ?? event.uris[0]
            if (uri === undefined) return
            const value = sourceFromDropUri(uri)
            if (value !== null) props.onSource(value)
          }}
        >
          <View
            role="alert"
            style={{
              paddingVertical: 10,
              paddingHorizontal: 12,
              borderWidth: hairline(),
              borderColor: `color-mix(in srgb, ${token('warning')} 35%, transparent)`,
              borderRadius: token('radius-lg'),
              borderCurve: 'continuous',
              backgroundColor: `color-mix(in srgb, ${token('warning')} 16%, ${token('card')})`,
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('caution-ink') }}>
              非官方插件市场可能包含恶意插件，损害设备。先核实来源并做好风险防范，再添加。
            </Text>
          </View>
          <TextField
            testID="plugins-marketplace-source"
            accessibilityLabel="插件市场来源"
            autoFocus={props.open()}
            value={props.source()}
            placeholder="GitHub 仓库、Git URL、文件或目录"
            onChange={({ value }) => props.onSource(value)}
            onSubmit={props.onSubmit}
          />
          <Text
            style={{
              fontSize: 12,
              lineHeight: 17,
              color: props.dragOver() ? token('primary') : token('muted-foreground'),
            }}
          >
            {props.dragOver() ? '松开以填入拖入的路径。' : '拖入文件或文件夹，或选择目录。'}
          </Text>
          <Checkbox
            testID="plugins-marketplace-risk"
            size="sm"
            checked={props.riskAccepted()}
            onChange={({ checked }) => props.onRisk(checked)}
            class="flex-row items-start gap-2"
            labelClass="flex-1 min-w-0"
          >
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('foreground') }}>
              我已了解风险，并已核实来源、做好风险防范。
            </Text>
          </Checkbox>
          {props.failure() === null ? null : (
            <Text role="alert" style={{ fontSize: 12, lineHeight: 17.4, color: token('destructive') }}>
              {props.failure()}
            </Text>
          )}
          <DialogFooter>
            <Button
              variant="secondary"
              size="sm"
              testID="plugins-marketplace-pick-directory"
              onPress={props.onPickFolder}
            >
              <Icon name="FolderOpen" color={token('foreground')} size={14} />
              选择目录
            </Button>
            <Button
              variant="default"
              size="sm"
              testID="plugins-marketplace-add"
              disabled={props.source().trim() === '' || !props.riskAccepted() || props.busy()}
              onPress={props.onSubmit}
            >
              添加插件市场
            </Button>
          </DialogFooter>
        </View>
      </DialogContent>
    </Dialog>
  )
}

function PluginBrowser(props: {
  readonly session: PluginsSession
  readonly tab: () => PluginsTab
  readonly query: () => string
  readonly onTab: (tab: PluginsTab) => void
  readonly onQuery: (value: string) => void
  readonly onOpen: (selection: PluginSelection) => void
  readonly onInstall: (entry: MarketplacePluginView) => void
  readonly onAddMarketplace: () => void
  readonly onInstallLocal: () => void
}) {
  return (
    <View style={{ gap: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
        <View style={{ minWidth: 0 }}>
          <Text style={{ fontSize: 30, lineHeight: 36, fontWeight: '600', color: token('foreground') }}>插件</Text>
          <Text style={{ marginTop: 8, fontSize: 12, lineHeight: 20, color: token('muted-foreground') }}>
            浏览插件市场，管理已安装的插件。
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <Button
            variant="ghost"
            iconOnly
            testID="plugins-refresh"
            accessibilityLabel="刷新插件列表"
            class="size-8 rounded-md p-0 hover:bg-sidebar-accent active:bg-sidebar-accent"
            onPress={() => void props.session.load()}
            style={{ width: 32, height: 32, borderRadius: token('radius-md'), borderCurve: 'continuous' }}
          >
            <Icon name="RotateCw" color={token('muted-foreground')} />
          </Button>
          <DropdownMenu
            align="end"
            trigger={
              <Button variant="default" size="sm" testID="plugins-add-menu" style={{ gap: 4 }}>
                <Icon name="Plus" color={token('primary-foreground')} size={14} />
                添加
                <Icon name="ChevronDown" color={token('primary-foreground')} size={14} />
              </Button>
            }
          >
            <DropdownMenuItem onSelect={props.onAddMarketplace} testID="plugins-add-marketplace-open">
              <Icon name="Plus" color={token('muted-foreground')} size={14} />
              添加插件市场…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={props.onInstallLocal} testID="host-plugins-install">
              <Icon name="FolderOpen" color={token('muted-foreground')} size={14} />
              安装本地 Host 插件…
            </DropdownMenuItem>
          </DropdownMenu>
        </View>
      </View>

      {props.session.failure() === null ? null : (
        <View style={{ marginTop: 16 }}>
          <FailureBar text={props.session.failure() ?? ''} onRetry={() => void props.session.load()} />
        </View>
      )}

      <Tabs
        value={props.tab()}
        onChange={(event) => {
          if (event.value === 'market' || event.value === 'installed') props.onTab(event.value)
        }}
        class="mt-6"
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <TabsList variant="default" size="sm" accessibilityLabel="插件分类">
            <TabsTrigger value="market">插件市场</TabsTrigger>
            <TabsTrigger value="installed">已安装</TabsTrigger>
          </TabsList>
          <View style={{ flex: 1, minWidth: 0 }} />
          <View style={{ width: 280, maxWidth: '100%' }}>
            <TextField
              testID="plugins-search"
              accessibilityLabel="搜索插件"
              value={props.query()}
              placeholder="搜索插件"
              leading={<Icon name="Search" color={token('muted-foreground')} size={14} />}
              onChange={({ value }) => props.onQuery(value)}
            />
          </View>
        </View>

        <View style={{ marginTop: 24 }}>
          <TabsContent value="market">
            <MarketPanel
              session={props.session}
              query={props.query}
              onOpen={props.onOpen}
              onInstall={props.onInstall}
            />
          </TabsContent>
          <TabsContent value="installed">
            <InstalledPanel
              session={props.session}
              query={props.query}
              onOpen={props.onOpen}
              onGoMarket={() => props.onTab('market')}
            />
          </TabsContent>
        </View>
      </Tabs>
    </View>
  )
}

function MarketPanel(props: {
  readonly session: PluginsSession
  readonly query: () => string
  readonly onOpen: (selection: PluginSelection) => void
  readonly onInstall: (entry: MarketplacePluginView) => void
}) {
  const needle = () => props.query().trim().toLowerCase()
  const marketplaces = () => props.session.marketplaces() ?? []
  const entries = () => props.session.entries() ?? []
  const discovered = () => props.session.discovered() ?? []
  const discoveredShown = () =>
    discovered().filter((entry) => matchesQuery([entry.name, entry.description, entry.id], needle()))
  const shown = () => entries().filter((entry) => matchesQuery([entry.name, entry.description, entry.id], needle()))
  const groups = () =>
    marketplaces()
      .map((marketplace) => ({
        marketplace,
        entries: shown().filter((entry) => marketplaceOf(entry.id) === marketplace.name),
      }))
      .filter((group) => group.entries.length > 0 || needle() === '')
  const loaded = () => props.session.marketplaces() !== null && props.session.entries() !== null
  const filtered = () => needle() !== ''
  const hasMatches = () => discoveredShown().length > 0 || shown().length > 0
  const installedOf = (entry: MarketplacePluginView): PluginView | null =>
    (props.session.plugins() ?? []).find((plugin) => plugin.id === entry.id) ?? null
  return (
    <View style={{ gap: 28 }}>
      <If when={loaded()} else={props.session.failure() === null ? <LoadingBlock text="正在读取插件市场…" /> : null}>
        <If
          when={hasMatches() || !filtered()}
          else={<EmptyState title="没有匹配的插件" description="换一个名称或说明中的关键词试试。" />}
        >
          <DiscoveryGroup
            session={props.session}
            query={props.query}
            entries={discoveredShown}
            installedOf={installedOf}
            onOpen={(entry) => props.onOpen({ kind: 'discovered', id: entry.id })}
            onInstall={props.onInstall}
          />
          <Each of={groups()} key={(group) => group.marketplace.name}>
            {(group) => (
              <View style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: token('foreground') }}>
                    {group().marketplace.name}
                  </Text>
                  <Badge variant="secondary">{SOURCE_TYPE_LABEL[group().marketplace.sourceType]}</Badge>
                  <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
                    {`${String(group().entries.length)} 个插件`}
                  </Text>
                  <View style={{ flex: 1, minWidth: 0 }} />
                  <Button
                    variant="ghost"
                    size="xs"
                    testID={`plugins-marketplace-refresh-${group().marketplace.name}`}
                    disabled={props.session.busy()}
                    onPress={() => void props.session.refreshMarketplace(group().marketplace.name)}
                  >
                    <Icon name="RotateCw" color={token('muted-foreground')} size={13} />
                    刷新
                  </Button>
                </View>
                <Text style={{ fontSize: 11, lineHeight: 16, numberOfLines: 1, color: token('muted-foreground') }}>
                  {group().marketplace.sourceUri}
                </Text>
                <If
                  when={group().entries.length > 0}
                  else={
                    <Text
                      style={{
                        paddingVertical: 16,
                        fontSize: 12,
                        lineHeight: 18,
                        color: token('muted-foreground'),
                      }}
                    >
                      这个市场里还没有插件。
                    </Text>
                  }
                >
                  <View
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: 4,
                      marginTop: 2,
                    }}
                  >
                    <Each of={group().entries} key={(entry) => entry.id}>
                      {(entry) => (
                        <MarketRow
                          entry={entry}
                          plugin={() => installedOf(entry())}
                          busy={() => props.session.busy()}
                          onOpen={() => props.onOpen({ kind: 'market', id: entry().id })}
                          onInstall={() => props.onInstall(entry())}
                          onToggle={(enabled) => {
                            const plugin = installedOf(entry())
                            if (plugin !== null) void props.session.setEnabled(plugin, enabled)
                          }}
                        />
                      )}
                    </Each>
                  </View>
                </If>
              </View>
            )}
          </Each>
        </If>
      </If>
    </View>
  )
}
const DISCOVERY_PAGE_SIZE = 24

function DiscoveryGroup(props: {
  readonly session: PluginsSession
  readonly query: () => string
  readonly entries: () => readonly MarketplacePluginView[]
  readonly installedOf: (entry: MarketplacePluginView) => PluginView | null
  readonly onOpen: (entry: MarketplacePluginView) => void
  readonly onInstall: (entry: MarketplacePluginView) => void
}) {
  const loading = () => props.session.discovered() === null
  const visible = signal(DISCOVERY_PAGE_SIZE)
  let lastQuery = props.query()
  effect(() => {
    const next = props.query()
    if (next === lastQuery) return
    lastQuery = next
    visible.set(DISCOVERY_PAGE_SIZE)
  })
  const shown = () => props.entries().slice(0, visible())
  const loadMore = (): void => {
    const total = props.entries().length
    if (visible() >= total) return
    visible.set(Math.min(visible() + DISCOVERY_PAGE_SIZE, total))
  }
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: token('foreground') }}>
          OMP 插件市场
        </Text>
        <Badge variant="secondary">内置</Badge>
        <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
          {loading() ? '' : `${String(props.entries().length)} 个插件`}
        </Text>
        <View style={{ flex: 1, minWidth: 0 }} />
        <Button
          variant="ghost"
          size="xs"
          testID="plugins-discovery-refresh"
          disabled={props.session.busy()}
          onPress={() => void props.session.refreshDiscovery()}
        >
          <Icon name="RotateCw" color={token('muted-foreground')} size={13} />
          刷新
        </Button>
      </View>
      <If
        when={!loading()}
        else={
          <Text style={{ paddingVertical: 16, fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
            正在发现 OMP 插件…
          </Text>
        }
      >
        <If
          when={props.entries().length > 0}
          else={
            <Text style={{ paddingVertical: 16, fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
              npm 上暂未发现匹配的 OMP 插件。
            </Text>
          }
        >
          <List
            each={shown()}
            viewport="parent"
            numColumns={2}
            estimatedItemSize={64}
            keyExtractor={(entry) => entry.id}
            contentStyle={{ rowGap: 4, columnGap: 4 }}
            onLoadMore={loadMore}
            loadMoreThreshold={0.5}
            testID="plugins-discovery-list"
          >
            {(entry) => (
              <MarketRow
                entry={entry}
                plugin={() => props.installedOf(entry())}
                busy={() => props.session.busy()}
                onOpen={() => props.onOpen(entry())}
                onInstall={() => props.onInstall(entry())}
                onToggle={(enabled) => {
                  const plugin = props.installedOf(entry())
                  if (plugin !== null) void props.session.setEnabled(plugin, enabled)
                }}
              />
            )}
          </List>
        </If>
      </If>
    </View>
  )
}

function InstalledPanel(props: {
  readonly session: PluginsSession
  readonly query: () => string
  readonly onOpen: (selection: PluginSelection) => void
  readonly onGoMarket: () => void
}) {
  const needle = () => props.query().trim().toLowerCase()
  const rows = (): InstalledEntry[] => {
    const omp: InstalledEntry[] = (props.session.plugins() ?? []).map((plugin) => ({
      kind: 'omp',
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      source: plugin.source,
      enabled: plugin.enabled,
      status: null,
      omp: plugin,
      host: null,
    }))
    const host: InstalledEntry[] = (props.session.hostPlugins() ?? []).map((plugin) => ({
      kind: 'host',
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      source: plugin.source,
      enabled: plugin.enabled,
      status: plugin.status,
      omp: null,
      host: plugin,
    }))
    return [...omp, ...host].filter((row) =>
      matchesQuery([row.name, row.description, row.id, row.source, row.kind === 'host' ? 'Host' : 'OMP'], needle()),
    )
  }
  const loaded = () => props.session.plugins() !== null || props.session.hostPlugins() !== null
  const filtered = () => needle() !== ''
  return (
    <View style={{ gap: 16 }}>
      <If when={loaded()} else={props.session.failure() === null ? <LoadingBlock text="正在读取已安装插件…" /> : null}>
        <If
          when={rows().length > 0}
          else={
            <EmptyState
              title={filtered() ? '没有匹配的已安装插件' : '尚未安装插件'}
              description={filtered() ? '换一个关键词试试。' : '从插件市场安装插件，或从“添加”菜单安装本地 Host 插件。'}
              actionLabel={filtered() ? undefined : '浏览插件市场'}
              onAction={filtered() ? undefined : props.onGoMarket}
            />
          }
        >
          <View style={listBoxStyle()}>
            <Each of={rows()} key={(row) => `${row.kind}:${row.id}`}>
              {(row, index) => (
                <InstalledRow
                  row={row}
                  divided={() => index() > 0}
                  busy={() => props.session.busy()}
                  onOpen={() => props.onOpen({ kind: row().kind, id: row().id })}
                  onToggle={(enabled) => {
                    const held = row()
                    if (held.kind === 'omp' && held.omp !== null) void props.session.setEnabled(held.omp, enabled)
                    if (held.kind === 'host' && held.host !== null)
                      void props.session.setHostEnabled(held.host, enabled)
                  }}
                />
              )}
            </Each>
          </View>
        </If>
      </If>
    </View>
  )
}

function PluginDetail(props: {
  readonly session: PluginsSession
  readonly selection: () => PluginSelection
  readonly onBack: () => void
  readonly onInstall: (entry: MarketplacePluginView) => void
  readonly onUninstallOmp: (plugin: PluginView) => void
  readonly onUninstallHost: (plugin: HostPluginView) => void
  readonly onReloadHost: (plugin: HostPluginView) => void
  readonly onSettingsHost: (plugin: HostPluginView) => void
}) {
  const market = () => {
    const current = props.selection()
    if (current.kind !== 'market') return null
    const entry = (props.session.entries() ?? []).find((item) => item.id === current.id)
    if (entry === undefined) return null
    const plugin = (props.session.plugins() ?? []).find((item) => item.id === entry.id) ?? null
    const marketplace =
      (props.session.marketplaces() ?? []).find((item) => item.name === marketplaceOf(entry.id)) ?? null
    return { entry, plugin, marketplace }
  }
  const discovered = () => {
    const current = props.selection()
    if (current.kind !== 'discovered') return null
    const entry = (props.session.discovered() ?? []).find((item) => item.id === current.id)
    if (entry === undefined) return null
    const plugin = (props.session.plugins() ?? []).find((item) => item.id === entry.id) ?? null
    return { entry, plugin, marketplace: null }
  }
  const omp = () => {
    const current = props.selection()
    if (current.kind !== 'omp') return null
    return (props.session.plugins() ?? []).find((item) => item.id === current.id) ?? null
  }
  const host = () => {
    const current = props.selection()
    if (current.kind !== 'host') return null
    return (props.session.hostPlugins() ?? []).find((item) => item.id === current.id) ?? null
  }
  return (
    <View style={{ gap: 20 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Button variant="ghost" size="sm" onPress={props.onBack}>
          <Icon name="ArrowLeft" color={token('muted-foreground')} size={14} />
          返回
        </Button>
      </View>

      <If when={props.selection().kind === 'market'}>
        <If when={market()} else={<LoadingBlock text="正在读取插件…" />}>
          {(facts) => (
            <MarketDetail
              facts={facts}
              session={props.session}
              onInstall={props.onInstall}
              onUninstall={props.onUninstallOmp}
            />
          )}
        </If>
      </If>
      <If when={props.selection().kind === 'discovered'}>
        <If when={discovered()} else={<LoadingBlock text="正在读取插件…" />}>
          {(facts) => (
            <MarketDetail
              facts={facts}
              origin={() => ({
                market: 'npm（自动发现）',
                source: `https://www.npmjs.com/package/${facts().entry.id}`,
              })}
              session={props.session}
              onInstall={props.onInstall}
              onUninstall={props.onUninstallOmp}
            />
          )}
        </If>
      </If>
      <If when={props.selection().kind === 'omp'}>
        <If when={omp()} else={<LoadingBlock text="正在读取插件…" />}>
          {(plugin) => <OmpDetail plugin={plugin} session={props.session} onUninstall={props.onUninstallOmp} />}
        </If>
      </If>
      <If when={props.selection().kind === 'host'}>
        <If when={host()} else={<LoadingBlock text="正在读取插件…" />}>
          {(plugin) => (
            <HostDetail
              plugin={plugin}
              session={props.session}
              onUninstall={props.onUninstallHost}
              onReload={props.onReloadHost}
              onSettings={props.onSettingsHost}
            />
          )}
        </If>
      </If>
    </View>
  )
}

function marketStatusOf(entry: MarketplacePluginView, plugin: PluginView | null): string {
  if (!entry.installed) return '尚未安装'
  return plugin?.enabled === true ? '已安装并启用；新会话可用' : '已安装，当前停用'
}

function MarketDetail(props: {
  readonly facts: () => {
    readonly entry: MarketplacePluginView
    readonly plugin: PluginView | null
    readonly marketplace: PluginMarketplaceView | null
  }
  readonly origin?: () => { readonly market: string; readonly source: string }
  readonly session: PluginsSession
  readonly onInstall: (entry: MarketplacePluginView) => void
  readonly onUninstall: (plugin: PluginView) => void
}) {
  const entry = () => props.facts().entry
  const plugin = () => props.facts().plugin
  const marketplace = () => props.facts().marketplace
  const versionLabel = () => (entry().version === '' ? '未标注版本' : `v${entry().version}`)
  const marketName = () => props.origin?.().market ?? marketplace()?.name ?? marketplaceOf(entry().id)
  const sourceUri = () => props.origin?.().source ?? marketplace()?.sourceUri ?? '未知来源'
  return (
    <View style={{ gap: 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 16 }}>
        <PluginGlyph name={entry().name} size={56} />
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 24, lineHeight: 30, fontWeight: '650', color: token('foreground') }}>
              {entry().name}
            </Text>
            {entry().version === '' ? null : <Badge variant="secondary">{`v${entry().version}`}</Badge>}
            <Badge variant={entry().installed ? 'success' : 'secondary'}>
              {entry().installed ? '已安装' : '未安装'}
            </Badge>
          </View>
          <Text style={{ fontSize: 13, lineHeight: 20, color: token('muted-foreground') }}>
            {entry().description === '' ? '暂无说明。' : entry().description}
          </Text>
          <MarketActions
            facts={props.facts}
            session={props.session}
            onInstall={props.onInstall}
            onUninstall={props.onUninstall}
          />
        </View>
      </View>

      <DetailSection title="信息">
        <InfoRow label="类型" value="OMP 插件" />
        <InfoRow label="来源市场" value={marketName()} />
        <InfoRow label="版本" value={versionLabel()} />
        <InfoRow label="来源" value={sourceUri()} />
        <InfoRow label="状态" value={marketStatusOf(entry(), plugin())} />
        {plugin() === null ? null : <InfoRow label="安装位置" value={plugin()?.source ?? ''} />}
      </DetailSection>

      <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
        OMP 插件与代理进程同权限运行。启停改动对之后新建的会话生效，正在运行的会话继续使用已加载的插件。
      </Text>
    </View>
  )
}

function MarketActions(props: {
  readonly facts: () => {
    readonly entry: MarketplacePluginView
    readonly plugin: PluginView | null
    readonly marketplace: PluginMarketplaceView | null
  }
  readonly session: PluginsSession
  readonly onInstall: (entry: MarketplacePluginView) => void
  readonly onUninstall: (plugin: PluginView) => void
}) {
  const entry = () => props.facts().entry
  const plugin = () => props.facts().plugin
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
      {entry().installed ? (
        <InstalledMarketActions entry={entry} plugin={plugin} session={props.session} onUninstall={props.onUninstall} />
      ) : (
        <UninstalledMarketActions entry={entry} session={props.session} onInstall={props.onInstall} />
      )}
    </View>
  )
}

function InstalledMarketActions(props: {
  readonly entry: () => MarketplacePluginView
  readonly plugin: () => PluginView | null
  readonly session: PluginsSession
  readonly onUninstall: (plugin: PluginView) => void
}) {
  const enabled = () => props.plugin()?.enabled === true
  const uninstall = (): void => {
    const held = props.plugin()
    if (held !== null) props.onUninstall(held)
  }
  const toggle = (checked: boolean): void => {
    const held = props.plugin()
    if (held !== null) void props.session.setEnabled(held, checked)
  }
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Switch
        size="sm"
        testID={`plugins-enabled-${props.entry().id}`}
        checked={enabled()}
        disabled={props.plugin() === null || props.session.busy()}
        accessibilityLabel={`启用 ${props.entry().name}`}
        onChange={({ checked }) => toggle(checked)}
      />
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
        {enabled() ? '已启用' : '已停用'}
      </Text>
      <View style={{ flex: 1, minWidth: 0 }} />
      <Button
        variant="destructive"
        size="sm"
        disabled={props.plugin() === null || props.session.busy()}
        onPress={uninstall}
      >
        卸载
      </Button>
    </View>
  )
}

function UninstalledMarketActions(props: {
  readonly entry: () => MarketplacePluginView
  readonly session: PluginsSession
  readonly onInstall: (entry: MarketplacePluginView) => void
}) {
  return (
    <>
      <Button
        variant="default"
        size="sm"
        testID={`plugins-install-${props.entry().id}`}
        disabled={props.session.busy()}
        onPress={() => props.onInstall(props.entry())}
      >
        安装
      </Button>
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>安装到用户范围的插件目录</Text>
    </>
  )
}

function OmpDetail(props: {
  readonly plugin: () => PluginView
  readonly session: PluginsSession
  readonly onUninstall: (plugin: PluginView) => void
}) {
  return (
    <View style={{ gap: 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 16 }}>
        <PluginGlyph name={props.plugin().name} size={56} icon="Layers" />
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 24, lineHeight: 30, fontWeight: '650', color: token('foreground') }}>
              {props.plugin().name}
            </Text>
            {props.plugin().version === '' ? null : <Badge variant="secondary">{`v${props.plugin().version}`}</Badge>}
            <Badge variant={props.plugin().enabled ? 'success' : 'secondary'}>
              {props.plugin().enabled ? '已启用' : '已停用'}
            </Badge>
          </View>
          <Text style={{ fontSize: 13, lineHeight: 20, color: token('muted-foreground') }}>
            {props.plugin().description === '' ? '暂无说明。' : props.plugin().description}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
            <Switch
              size="sm"
              testID={`plugins-enabled-${props.plugin().id}`}
              checked={props.plugin().enabled}
              disabled={props.session.busy()}
              accessibilityLabel={`启用 ${props.plugin().name}`}
              onChange={({ checked }) => void props.session.setEnabled(props.plugin(), checked)}
            />
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
              {props.plugin().enabled ? '已启用' : '已停用'}
            </Text>
            <View style={{ flex: 1, minWidth: 0 }} />
            <Button
              variant="destructive"
              size="sm"
              disabled={props.session.busy()}
              onPress={() => props.onUninstall(props.plugin())}
            >
              卸载
            </Button>
          </View>
        </View>
      </View>

      <DetailSection title="信息">
        <InfoRow label="类型" value="OMP 插件" />
        <InfoRow label="标识" value={props.plugin().id} />
        <InfoRow label="版本" value={props.plugin().version === '' ? '未标注版本' : `v${props.plugin().version}`} />
        <InfoRow label="状态" value={props.plugin().enabled ? '已启用；新会话可用' : '已停用'} />
        <InfoRow label="安装位置" value={props.plugin().source} />
      </DetailSection>

      <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
        启停、安装与卸载写入用户范围的插件目录，改动对之后新建的会话生效，正在运行的会话继续使用已加载的插件。
      </Text>
    </View>
  )
}

function HostDetail(props: {
  readonly plugin: () => HostPluginView
  readonly session: PluginsSession
  readonly onUninstall: (plugin: HostPluginView) => void
  readonly onReload: (plugin: HostPluginView) => void
  readonly onSettings: (plugin: HostPluginView) => void
}) {
  const plugin = () => props.plugin()
  return (
    <View style={{ gap: 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 16 }}>
        <PluginGlyph name={plugin().name} size={56} icon="Plug" />
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 24, lineHeight: 30, fontWeight: '650', color: token('foreground') }}>
              {plugin().name}
            </Text>
            <Badge variant="secondary">{`v${plugin().version}`}</Badge>
            <Badge variant={HOST_STATUS_TONE[plugin().status]}>{HOST_STATUS_SHORT[plugin().status]}</Badge>
          </View>
          <Text style={{ fontSize: 13, lineHeight: 20, color: token('muted-foreground') }}>
            {plugin().description === '' ? '暂无说明。' : plugin().description}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            <Switch
              size="sm"
              testID={`host-plugins-enabled-${plugin().id}`}
              checked={plugin().enabled}
              disabled={props.session.busy()}
              accessibilityLabel={`启用 ${plugin().name}`}
              onChange={({ checked }) => void props.session.setHostEnabled(plugin(), checked)}
            />
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
              {plugin().enabled ? '已启用' : '已停用'}
            </Text>
            {plugin().hasSettings ? (
              <Button
                variant="secondary"
                size="sm"
                testID={`host-plugins-settings-${plugin().id}`}
                disabled={props.session.busy()}
                onPress={() => props.onSettings(plugin())}
              >
                设置
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              testID={`host-plugins-reload-${plugin().id}`}
              disabled={props.session.busy() || !plugin().enabled}
              onPress={() => props.onReload(plugin())}
            >
              重新加载
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={props.session.busy()}
              onPress={() => props.onUninstall(plugin())}
            >
              卸载
            </Button>
          </View>
        </View>
      </View>

      {plugin().error === null ? null : (
        <View role="alert">
          <FailureBar text={plugin().error ?? ''} onRetry={() => props.onReload(plugin())} />
        </View>
      )}

      <DetailSection title="信息">
        <InfoRow label="类型" value="Host 插件" />
        <InfoRow label="标识" value={plugin().id} />
        <InfoRow label="版本" value={`v${plugin().version}`} />
        <InfoRow label="API 版本" value={`v${String(plugin().apiVersion)}`} />
        <InfoRow label="发布者" value={plugin().publisher === '' ? '未标注' : plugin().publisher} />
        <InfoRow label="状态" value={HOST_STATUS_LABEL[plugin().status]} />
        <InfoRow label="安装位置" value={plugin().source} />
      </DetailSection>

      <DetailSection title="能力">
        {plugin().tools.length === 0 && plugin().commands.length === 0 && plugin().events.length === 0 ? (
          <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
            未声明工具、命令或事件。
          </Text>
        ) : (
          <>
            {plugin().tools.length === 0 ? null : <InfoRow label="工具" value={plugin().tools.join('、')} />}
            {plugin().commands.length === 0 ? null : <InfoRow label="命令" value={plugin().commands.join('、')} />}
            {plugin().events.length === 0 ? null : <InfoRow label="事件" value={plugin().events.join('、')} />}
          </>
        )}
      </DetailSection>

      <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
        Host 插件在独立进程中运行，启用后其工具注册到会话，停用立即拒绝新调用。设置按插件命名空间保存。
      </Text>
    </View>
  )
}

function MarketRow(props: {
  readonly entry: () => MarketplacePluginView
  readonly plugin: () => PluginView | null
  readonly busy: () => boolean
  readonly onOpen: () => void
  readonly onInstall: () => void
  readonly onToggle: (enabled: boolean) => void
}) {
  return (
    <View
      testID={`plugin-entry-${props.entry().id}`}
      hoverStyle={{ backgroundColor: token('control-hover') }}
      style={{
        minHeight: 64,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
      }}
    >
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        accessibilityLabel={`查看 ${props.entry().name}`}
        hoverStyle={{ backgroundColor: 'transparent' }}
        onPress={props.onOpen}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
        }}
      >
        <PluginGlyph name={props.entry().name} size={40} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <Text
              style={{
                fontSize: 13,
                lineHeight: 17,
                fontWeight: '600',
                numberOfLines: 1,
                flexShrink: 1,
                minWidth: 0,
                color: token('foreground'),
              }}
            >
              {props.entry().name}
            </Text>
            {props.entry().version === '' ? null : (
              <Text style={{ fontSize: 11, lineHeight: 15, flexShrink: 0, color: token('muted-foreground') }}>
                {`v${props.entry().version}`}
              </Text>
            )}
          </View>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              numberOfLines: 1,
              color: token('muted-foreground'),
            }}
          >
            {props.entry().description === '' ? '暂无说明' : props.entry().description}
          </Text>
        </View>
      </Button>
      {props.entry().installed ? (
        <Switch
          size="sm"
          testID={`plugins-enabled-${props.entry().id}`}
          checked={props.plugin()?.enabled === true}
          disabled={props.plugin() === null || props.busy()}
          accessibilityLabel={`启用 ${props.entry().name}`}
          onChange={({ checked }) => props.onToggle(checked)}
        />
      ) : (
        <Button
          variant="secondary"
          size="xs"
          testID={`plugins-install-${props.entry().id}`}
          disabled={props.busy()}
          onPress={props.onInstall}
        >
          安装
        </Button>
      )}
    </View>
  )
}

function InstalledRow(props: {
  readonly row: () => InstalledEntry
  readonly divided: () => boolean
  readonly busy: () => boolean
  readonly onOpen: () => void
  readonly onToggle: (enabled: boolean) => void
}) {
  const row = () => props.row()
  return (
    <View
      testID={`plugin-installed-${row().id}`}
      hoverStyle={{ backgroundColor: token('control-hover') }}
      style={{
        position: 'relative',
        minHeight: 58,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
      }}
    >
      {props.divided() ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 14,
            right: 14,
            height: hairline(),
            backgroundColor: token('settings-divider'),
            pointerEvents: 'none',
          }}
        />
      ) : null}
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        accessibilityLabel={`查看 ${row().name}`}
        hoverStyle={{ backgroundColor: 'transparent' }}
        onPress={props.onOpen}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
        }}
      >
        <PluginGlyph name={row().name} size={36} icon={row().kind === 'host' ? 'Plug' : 'Layers'} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <Text
              style={{
                fontSize: 13,
                lineHeight: 17,
                fontWeight: '550',
                numberOfLines: 1,
                flexShrink: 1,
                minWidth: 0,
                color: token('foreground'),
              }}
            >
              {row().name}
            </Text>
            {row().version === '' ? null : (
              <Text style={{ fontSize: 11, lineHeight: 15, flexShrink: 0, color: token('muted-foreground') }}>
                {`v${row().version}`}
              </Text>
            )}
            <Badge variant="secondary">{row().kind === 'host' ? 'Host' : 'OMP'}</Badge>
            {hostIssueOf(row().status) === null ? null : (
              <Badge variant={HOST_STATUS_TONE[row().status ?? 'installed']}>
                {HOST_STATUS_SHORT[row().status ?? 'installed']}
              </Badge>
            )}
          </View>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              numberOfLines: 1,
              color: token('muted-foreground'),
            }}
          >
            {row().description === '' ? row().source : row().description}
          </Text>
        </View>
      </Button>
      <Switch
        size="sm"
        testID={`plugin-enabled-${row().kind}-${row().id}`}
        checked={row().enabled}
        disabled={props.busy()}
        accessibilityLabel={`启用 ${row().name}`}
        onChange={({ checked }) => props.onToggle(checked)}
      />
    </View>
  )
}

function PluginGlyph(props: { readonly name: string; readonly size?: number; readonly icon?: IconName }) {
  const size = props.size ?? 36
  const hash = glyphHashOf(props.name)
  const icon = props.icon ?? GLYPH_ICONS[hash % GLYPH_ICONS.length] ?? 'Package'
  const color = GLYPH_COLORS[hash % GLYPH_COLORS.length] ?? 'chart-1'
  return (
    <View
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: token('muted'),
      }}
    >
      <Icon name={icon} color={token(color)} size={Math.round(size * 0.48)} />
    </View>
  )
}

function EmptyState(props: {
  readonly title: string
  readonly description: string
  readonly actionLabel?: string
  readonly onAction?: () => void
}) {
  return (
    <Empty
      style={{
        minHeight: 200,
        paddingVertical: 28,
        paddingHorizontal: 24,
        borderWidth: hairline(),
        borderStyle: 'dashed',
        borderColor: token('border'),
        borderRadius: token('radius-xl'),
        borderCurve: 'continuous',
        backgroundColor: token('card'),
      }}
    >
      <EmptyHeader>
        <EmptyTitle>{props.title}</EmptyTitle>
        <EmptyDescription>{props.description}</EmptyDescription>
      </EmptyHeader>
      {props.actionLabel === undefined || props.onAction === undefined ? null : (
        <EmptyContent>
          <Button variant="secondary" size="sm" onPress={props.onAction}>
            {props.actionLabel}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  )
}

function LoadingBlock(props: { readonly text: string }) {
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: 40 }}>
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>{props.text}</Text>
    </View>
  )
}

function FailureBar(props: { readonly text: string; readonly onRetry: () => void }) {
  return (
    <View
      role="alert"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: hairline(),
        borderColor: token('destructive'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('card'),
      }}
    >
      <Icon name="CircleAlert" color={token('destructive')} size={16} />
      <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 17, color: token('destructive') }}>
        {props.text}
      </Text>
      <Button variant="ghost" size="xs" onPress={props.onRetry}>
        重试
      </Button>
    </View>
  )
}

function DetailSection(props: { readonly title: string; readonly children: JSX.Element }) {
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '600', color: token('foreground') }}>{props.title}</Text>
      <View style={{ height: hairline(), backgroundColor: token('divider') }} />
      <View style={{ gap: 8 }}>{props.children}</View>
    </View>
  )
}

function InfoRow(props: { readonly label: string; readonly value: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 16 }}>
      <Text
        style={{
          width: 110,
          flexShrink: 0,
          fontSize: 12,
          lineHeight: 18,
          color: token('muted-foreground'),
        }}
      >
        {props.label}
      </Text>
      <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 18, color: token('foreground') }}>
        {props.value}
      </Text>
    </View>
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

function listBoxStyle() {
  return {
    paddingVertical: 6,
    borderWidth: hairline(),
    borderColor: token('card-frame'),
    borderRadius: token('radius-lg'),
    borderCurve: 'continuous' as const,
    backgroundColor: token('card'),
    overflow: 'hidden' as const,
  }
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
