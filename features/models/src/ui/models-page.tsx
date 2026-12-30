import { hairline, Icon, type IconName, Segmented, SettingsContent, TextField } from '@poietica/design-system'
import { effect, reduceMotion, Scroll, signal, Text, token, View } from 'nsh'
import { Collapsible } from 'nsh/base'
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
  Switch,
} from 'nsh-ui'
import { canSignInOf, ModelsLoginController, ModelsLoginDialog, ProviderAuth, signedInOf } from './models-auth'
import { ProviderForm } from './models-form'
import type { ModelsSession } from './models-session'
import {
  type CatalogProvider,
  type ModelCatalogData,
  type ModelDescriptor,
  type ModelProvider,
  modelAlias,
  reconcileProviderOrder,
} from './models-view'

export interface ModelsPageProps {
  readonly session: ModelsSession
  readonly hiddenModels: () => readonly string[]
  readonly providerOrder: () => readonly string[]
  readonly onVisibilityChange: (alias: string, visible: boolean) => void
}

const COLLAPSED_MODEL_LIMIT = 8
const ADD_PROVIDER = '__add_provider__'
const EMPTY_MODELS: readonly ModelDescriptor[] = []
const EMPTY_PROVIDERS: readonly ModelProvider[] = []

export function ModelsPage(props: ModelsPageProps) {
  const session = props.session
  const actionError = signal<string | null>(null)
  const removing = signal<string | null>(null)
  const login = new ModelsLoginController(session)

  effect(() => {
    let disposed = false
    void Promise.resolve().then(() => {
      if (!disposed) session.start()
    })
    return () => {
      disposed = true
    }
  })
  effect(() => () => {
    login.dispose()
  })

  const run = async (action: () => Promise<void>, fallback = '模型配置写入失败，请重试。'): Promise<boolean> => {
    actionError.set(null)
    try {
      await action()
      return true
    } catch (cause) {
      actionError.set(cause instanceof Error && cause.message !== '' ? cause.message : fallback)
      return false
    }
  }

  const data = () => session.snapshot()
  const removingCustom = () => {
    const id = removing()
    return (
      id !== null &&
      (data()?.providers.some((provider) => provider.id === id && provider.providerType === 'custom') ?? false)
    )
  }

  return (
    <SettingsContent testID="models-page" title="模型">
      <View style={{ flexDirection: 'column', gap: 20 }}>
        <If when={data() === null}>
          {() =>
            session.error() !== null ? (
              <NoticeBar text={session.error() ?? ''} retryLabel="重试" onRetry={() => void session.load()} />
            ) : (
              <ModelsEmpty text="正在读取模型配置…" />
            )
          }
        </If>

        <If when={data() !== null}>
          {() => (
            <>
              {actionError() === null ? null : <Notice text={actionError() ?? ''} />}
              <ConfiguredModels
                data={() => data()}
                loading={() => session.loading() || session.mutating()}
                hidden={props.hiddenModels}
                onVisibilityChange={props.onVisibilityChange}
                onRefresh={() => void run(() => session.refreshFromSources(), '模型元数据刷新失败，请重试。')}
              />
              <ProviderWorkspace
                session={session}
                login={login}
                data={() => data()}
                providerOrder={props.providerOrder}
                onRemove={(providerId) => removing.set(providerId)}
                onVisibilityChange={props.onVisibilityChange}
                run={run}
              />
            </>
          )}
        </If>
      </View>

      <AlertDialog
        open={removing() !== null}
        onOpenChange={({ open, reason }) => {
          if (!open && reason !== 'select' && !session.mutating()) removing.set(null)
        }}
      >
        <AlertDialogContent testID="provider-remove-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{removingCustom() ? '删除这个供应商？' : '移除这个供应商？'}</AlertDialogTitle>
            <AlertDialogDescription>
              {removingCustom()
                ? `删除 ${removing() ?? ''} 后，它的模型与密钥一起从 agent 配置里移除。`
                : `将清除 ${removing() ?? ''} 的 API Key 并退出账号登录。之后可以从目录重新添加。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              testID="confirm-cancel"
              disabled={session.mutating()}
              onPress={() => {
                if (!session.mutating()) removing.set(null)
              }}
            >
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              variant="destructive"
              loading={session.mutating()}
              onPress={() => {
                const providerId = removing()
                removing.set(null)
                if (providerId !== null) {
                  void run(() => session.deleteProvider(providerId))
                }
              }}
            >
              {removingCustom() ? '删除' : '移除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ModelsLoginDialog login={login} />
    </SettingsContent>
  )
}

function ConfiguredModels(props: {
  readonly data: () => ModelCatalogData | null
  readonly loading: () => boolean
  readonly hidden: () => readonly string[]
  readonly onVisibilityChange: (alias: string, visible: boolean) => void
  readonly onRefresh: () => void
}) {
  const query = signal('')
  const showAll = signal(false)

  const models = () => {
    const snapshot = props.data()
    if (snapshot === null) return []
    const needle = query().trim().toLowerCase()
    const matched =
      needle === ''
        ? snapshot.models
        : snapshot.models.filter(
            (model) =>
              (model.displayName ?? model.model).toLowerCase().includes(needle) ||
              model.model.toLowerCase().includes(needle) ||
              model.provider.toLowerCase().includes(needle),
          )
    return showAll() || needle !== '' ? matched : matched.slice(0, COLLAPSED_MODEL_LIMIT)
  }
  const hidden = () => new Set(props.hidden())
  const total = () => props.data()?.models.length ?? 0

  return (
    <View style={{ gap: 8 }}>
      <BlockLabel text="已配置的模型" />
      <View style={{ ...cardStyle(), paddingVertical: 10 }}>
        <View
          style={{
            position: 'relative',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 14,
            paddingBottom: 10,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <TextField
              testID="models-search"
              value={query()}
              placeholder="搜索模型"
              accessibilityLabel="搜索已配置模型"
              onChange={({ value }) => query.set(value)}
            />
          </View>
          <ModelsIconButton
            testID="models-refresh"
            name="RotateCw"
            label="从模型来源刷新元数据"
            disabled={props.loading}
            onPress={props.onRefresh}
          />
          <View
            style={{
              position: 'absolute',
              left: 14,
              right: 14,
              bottom: 0,
              height: hairline(),
              backgroundColor: token('settings-divider'),
            }}
          />
        </View>

        {models().length === 0 ? (
          <ModelsEmpty text="还没有配置模型" />
        ) : (
          <View style={{ flexDirection: 'column' }}>
            <Each of={models()} key={(model) => `${model.provider}/${model.model}`}>
              {(model, index) => (
                <ConfiguredModelRow
                  model={model}
                  divided={index() > 0}
                  visible={() => !hidden().has(modelAlias(model().provider, model().model))}
                  onVisibleChange={({ checked }) =>
                    props.onVisibilityChange(modelAlias(model().provider, model().model), checked)
                  }
                />
              )}
            </Each>
          </View>
        )}
      </View>
      {total() > COLLAPSED_MODEL_LIMIT && query().trim() === '' ? (
        <Text
          role="button"
          accessibilityLabel={showAll() ? '收起模型列表' : '查看全部模型'}
          onPress={() => showAll.set(!showAll())}
          hoverStyle={{ textDecorationLine: 'underline' }}
          focusVisibleStyle={{ textDecorationLine: 'underline' }}
          style={{
            alignSelf: 'flex-start',
            marginTop: -4,
            marginLeft: 14,
            fontSize: 12,
            lineHeight: 17.4,
            color: token('primary'),
          }}
        >
          {showAll() ? '收起模型列表' : '查看全部模型'}
        </Text>
      ) : null}
    </View>
  )
}

function ConfiguredModelRow(props: {
  readonly model: () => ModelDescriptor
  readonly divided: boolean
  readonly visible: () => boolean
  readonly onVisibleChange: (event: { checked: boolean }) => void
}) {
  const name = () => props.model().displayName ?? props.model().model
  return (
    <View
      style={{
        position: 'relative',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        paddingVertical: 8,
        paddingHorizontal: 14,
      }}
    >
      {props.divided ? (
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
      <View style={{ flexShrink: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontSize: 13, lineHeight: 17.55, fontWeight: '550', color: token('foreground') }}>{name()}</Text>
        <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('muted-foreground') }}>
          {`${props.model().model} · ${formatCount(props.model().maxContextSize)} 上下文`}
        </Text>
      </View>
      <View style={{ flexShrink: 0 }}>
        <Switch
          testID={`model-visible-${props.model().provider}-${props.model().model}`}
          size="sm"
          accessibilityLabel={`在输入框中显示 ${name()}`}
          checked={props.visible()}
          onChange={props.onVisibleChange}
        />
      </View>
    </View>
  )
}

function ProviderWorkspace(props: {
  readonly session: ModelsSession
  readonly login: ModelsLoginController
  readonly data: () => ModelCatalogData | null
  readonly providerOrder: () => readonly string[]
  readonly onRemove: (providerId: string) => void
  readonly onVisibilityChange: (alias: string, visible: boolean) => void
  readonly run: (action: () => Promise<void>, fallback?: string) => Promise<boolean>
}) {
  const openId = signal<string | null>(null)
  const providers = () => {
    const snapshot = props.data()
    if (snapshot === null) return EMPTY_PROVIDERS
    return reconcileProviderOrder(snapshot.providers, props.providerOrder())
  }
  const modelsByProvider = () => {
    const grouped = new Map<string, ModelDescriptor[]>()
    for (const model of props.data()?.models ?? []) {
      const held = grouped.get(model.provider)
      if (held === undefined) grouped.set(model.provider, [model])
      else held.push(model)
    }
    return grouped
  }
  const open = () => {
    const id = openId()
    if (id === ADD_PROVIDER) return id
    return id !== null && providers().some((provider) => provider.id === id) ? id : null
  }

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <BlockLabel text="供应商" />
        <Button
          testID="models-add-provider"
          size="xs"
          variant="secondary"
          style={{ gap: 6 }}
          onPress={() => openId.set(open() === ADD_PROVIDER ? null : ADD_PROVIDER)}
        >
          <Icon name="Plus" color={token('foreground')} size={14} />
          添加供应商
        </Button>
      </View>
      <View style={cardStyle()}>
        <If when={open() === ADD_PROVIDER}>
          {() => (
            <AddProviderItem
              session={props.session}
              login={props.login}
              data={props.data}
              onClose={() => openId.set(null)}
              onOpen={(id) => openId.set(id)}
              onVisibilityChange={props.onVisibilityChange}
              run={props.run}
            />
          )}
        </If>
        <Each of={providers()} key={(provider) => provider.id}>
          {(provider, index) => (
            <ProviderItem
              session={props.session}
              login={props.login}
              provider={provider}
              data={props.data}
              models={() => modelsByProvider().get(provider().id) ?? EMPTY_MODELS}
              open={() => open() === provider().id}
              divided={() => open() === ADD_PROVIDER || index() > 0}
              onToggle={() => openId.set(open() === provider().id ? null : provider().id)}
              onRemove={() => props.onRemove(provider().id)}
              run={props.run}
            />
          )}
        </Each>
        <If when={providers().length === 0 && open() !== ADD_PROVIDER}>
          {() => <ModelsEmpty text="还没有供应商，点右上角添加" />}
        </If>
      </View>
    </View>
  )
}

function ProviderItem(props: {
  readonly session: ModelsSession
  readonly login: ModelsLoginController
  readonly provider: () => ModelProvider
  readonly data: () => ModelCatalogData | null
  readonly models: () => readonly ModelDescriptor[]
  readonly open: () => boolean
  readonly divided: () => boolean
  readonly onToggle: () => void
  readonly onRemove: () => void
  readonly run: (action: () => Promise<void>, fallback?: string) => Promise<boolean>
}) {
  const custom = () => props.provider().providerType === 'custom'
  const method = () =>
    custom() ? null : signedInOf(props.session.logins(), props.provider().id) ? '账号登录' : 'API Key'
  const meta = () => {
    const count = props.models().length
    return method() === null ? `${String(count)}\u00A0个模型` : `${method() ?? ''} · ${String(count)}\u00A0个模型`
  }
  const trigger = (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={`provider-${props.provider().id}`}
      onPress={props.onToggle}
      hoverStyle={{ backgroundColor: hoverLift() }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 11,
        paddingHorizontal: 14,
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
      }}
    >
      <View style={{ minWidth: 0, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text
          style={{
            minWidth: 0,
            fontSize: 13,
            lineHeight: 17.55,
            fontWeight: '550',
            numberOfLines: 1,
            color: token('foreground'),
          }}
        >
          {props.provider().id}
        </Text>
        {custom() ? <Pill text="自定义" /> : null}
      </View>
      <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text
          style={{
            fontSize: 12,
            lineHeight: 17.4,
            fontVariant: ['tabular-nums'],
            color: token('muted-foreground'),
          }}
        >
          {meta()}
        </Text>
        <View
          style={{
            rotate: props.open() ? 180 : 0,
            transitionProperty: 'all',
            transitionDuration: reduceMotion() ? 0 : 140,
          }}
        >
          <Icon name="ChevronDown" color={token('muted-foreground')} size={16} />
        </View>
      </View>
    </Button>
  )

  return (
    <View
      style={{
        ...(props.divided() ? { borderTopWidth: hairline(), borderTopColor: token('settings-divider') } : {}),
      }}
    >
      {trigger}
      <Collapsible
        open={props.open()}
        reveal
        revealSpring={{ stiffness: 400, damping: 40 }}
        testID={`provider-panel-${props.provider().id}`}
        content={
          <View
            style={{
              borderTopWidth: hairline(),
              borderTopColor: token('settings-divider'),
              backgroundColor: token('inset-surface'),
              padding: 14,
            }}
          >
            {custom() ? (
              <ProviderForm
                session={props.session}
                current={{ provider: props.provider(), models: props.models() }}
                disabled={() => props.session.mutating()}
                onSaved={() => props.onToggle()}
                onRemove={props.onRemove}
                run={props.run}
              />
            ) : (
              <View style={{ gap: 12 }}>
                <ProviderAuth
                  session={props.session}
                  login={props.login}
                  providerId={props.provider().id}
                  configured={() => props.provider().hasApiKey}
                  disabled={() => props.session.mutating()}
                />
                <View style={{ flexDirection: 'row', paddingTop: 4 }}>
                  <Button size="xs" variant="destructive" disabled={props.session.mutating()} onPress={props.onRemove}>
                    移除供应商
                  </Button>
                </View>
              </View>
            )}
          </View>
        }
      />
    </View>
  )
}

function AddProviderItem(props: {
  readonly session: ModelsSession
  readonly login: ModelsLoginController
  readonly data: () => ModelCatalogData | null
  readonly onClose: () => void
  readonly onOpen: (id: string) => void
  readonly onVisibilityChange: (alias: string, visible: boolean) => void
  readonly run: (action: () => Promise<void>, fallback?: string) => Promise<boolean>
}) {
  const mode = signal<'catalog' | 'manual'>('catalog')
  const modes = [
    { value: 'catalog' as const, label: '从目录添加' },
    { value: 'manual' as const, label: '手动添加' },
  ]
  return (
    <View>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        onPress={props.onClose}
        hoverStyle={{ backgroundColor: hoverLift() }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingVertical: 11,
          paddingHorizontal: 14,
          borderRadius: token('radius-lg'),
          borderCurve: 'continuous',
        }}
      >
        添加供应商
        <View style={{ rotate: 180, transitionProperty: 'all', transitionDuration: reduceMotion() ? 0 : 140 }}>
          <Icon name="ChevronDown" color={token('muted-foreground')} size={16} />
        </View>
      </Button>
      <Collapsible
        open={true}
        reveal
        revealSpring={{ stiffness: 400, damping: 40 }}
        testID="provider-add-panel"
        content={
          <View
            style={{
              borderTopWidth: hairline(),
              borderTopColor: token('settings-divider'),
              backgroundColor: token('inset-surface'),
              padding: 14,
            }}
          >
            <View style={{ flexDirection: 'row' }}>
              <Segmented
                testID="models-add-mode"
                accessibilityLabel="添加方式"
                value={mode()}
                options={modes}
                itemTestID={(value) => `models-add-mode-${value}`}
                onChange={({ value }) => mode.set(value)}
              />
            </View>
            <View style={{ paddingTop: 12 }}>
              {mode() === 'catalog' ? (
                <CatalogAddTab
                  session={props.session}
                  login={props.login}
                  data={props.data}
                  onImported={(id) => {
                    props.onClose()
                    props.onOpen(id)
                  }}
                  onVisibilityChange={props.onVisibilityChange}
                  run={props.run}
                />
              ) : (
                <ProviderForm
                  session={props.session}
                  disabled={() => props.session.mutating()}
                  onSaved={(id) => {
                    props.onClose()
                    props.onOpen(id)
                  }}
                  onCancel={props.onClose}
                  run={props.run}
                />
              )}
            </View>
          </View>
        }
      />
    </View>
  )
}

function CatalogAddTab(props: {
  readonly session: ModelsSession
  readonly login: ModelsLoginController
  readonly data: () => ModelCatalogData | null
  readonly onImported: (id: string) => void
  readonly onVisibilityChange: (alias: string, visible: boolean) => void
  readonly run: (action: () => Promise<void>, fallback?: string) => Promise<boolean>
}) {
  const query = signal('')
  const selected = signal<CatalogProvider | null>(null)

  const configured = () => new Set((props.data()?.providers ?? []).map((provider) => provider.id))
  const catalog = () => {
    const needle = query().trim().toLowerCase()
    const configuredIds = configured()
    const matched = (props.data()?.catalog ?? []).filter(
      (provider) =>
        !configuredIds.has(provider.id) &&
        !provider.rejected &&
        provider.models.length > 0 &&
        (needle === '' || provider.name.toLowerCase().includes(needle) || provider.id.toLowerCase().includes(needle)),
    )
    const entries = props.session.logins()
    return [
      ...matched.filter((provider) => canSignInOf(entries, provider.id)),
      ...matched.filter((provider) => !canSignInOf(entries, provider.id)),
    ]
  }

  const finish = async (selectedId: string, modelIds: readonly string[]) => {
    await props.run(() => props.session.refreshFromSources(), '模型元数据刷新失败，请重试。')
    for (const modelId of modelIds) {
      props.onVisibilityChange(modelAlias(selectedId, modelId), true)
    }
    props.onImported(selectedId)
  }

  return (
    <View style={{ gap: 10 }}>
      <If when={selected() !== null}>
        {() => (
          <View style={{ gap: 10 }}>
            <Button
              variant="ghost"
              class="h-auto justify-start p-0 font-normal"
              accessibilityLabel="返回目录列表"
              onPress={() => selected.set(null)}
              hoverStyle={{ backgroundColor: token('sunken') }}
              style={{
                alignSelf: 'flex-start',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingVertical: 4,
                paddingHorizontal: 6,
                borderRadius: token('radius-md'),
                borderCurve: 'continuous',
              }}
            >
              <Icon name="ArrowLeft" color={token('muted-foreground')} size={14} />
              返回目录列表
            </Button>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Text style={{ fontSize: 13, lineHeight: 17.55, fontWeight: '550', color: token('foreground') }}>
                {selected()?.name ?? ''}
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('muted-foreground') }}>
                {`${String(selected()?.models.length ?? 0)}\u00A0个模型`}
              </Text>
            </View>
            <ProviderAuth
              session={props.session}
              login={props.login}
              providerId={selected()?.id ?? ''}
              configured={() => false}
              disabled={() => props.session.mutating()}
              submitLabel="添加"
              onAuthorized={() => {
                const held = selected()
                if (held !== null) {
                  return finish(
                    held.id,
                    held.models.map((model) => model.id),
                  )
                }
                return undefined
              }}
            />
          </View>
        )}
      </If>

      <If when={selected() === null}>
        {() => (
          <View style={{ gap: 10 }}>
            <TextField
              testID="models-catalog-search"
              value={query()}
              placeholder="搜索供应商"
              accessibilityLabel="搜索供应商"
              style={{ borderRadius: token('radius-md'), borderCurve: 'continuous' }}
              onChange={({ value }) => query.set(value)}
            />
            <View
              style={{
                flexDirection: 'column',
                maxHeight: 280,
                borderWidth: hairline(),
                borderColor: token('settings-divider'),
                borderRadius: token('radius-lg'),
                borderCurve: 'continuous',
                backgroundColor: token('card'),
                overflow: 'hidden',
              }}
            >
              <Scroll scrollbar={false} style={{ maxHeight: 280 }}>
                <If when={catalog().length === 0}>{() => <ModelsEmpty text="没有匹配的目录项" />}</If>
                <Each of={catalog()} key={(provider) => provider.id}>
                  {(provider, index) => (
                    <CatalogRow
                      provider={provider}
                      divided={() => index() > 0}
                      signIn={() => canSignInOf(props.session.logins(), provider().id)}
                      disabled={() => props.session.mutating()}
                      onPress={() => selected.set(provider())}
                    />
                  )}
                </Each>
              </Scroll>
            </View>
          </View>
        )}
      </If>
    </View>
  )
}

function CatalogRow(props: {
  readonly provider: () => CatalogProvider
  readonly divided: () => boolean
  readonly signIn: () => boolean
  readonly disabled: () => boolean
  readonly onPress: () => void
}) {
  const hovered = signal(false)
  const active = () => hovered() && !props.disabled()
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      accessibilityLabel={props.provider().name}
      accessibilityState={{ disabled: props.disabled() }}
      onPress={() => {
        if (!props.disabled()) props.onPress()
      }}
      onMouseEnter={() => {
        if (!props.disabled()) hovered.set(true)
      }}
      onMouseLeave={() => hovered.set(false)}
      style={{
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 9,
        paddingHorizontal: 12,
        ...(props.divided() ? { borderTopWidth: hairline(), borderTopColor: token('settings-divider') } : {}),
        backgroundColor: active() ? token('list-active') : 'transparent',
        opacity: props.disabled() ? 0.5 : 1,
      }}
    >
      <View style={{ minWidth: 0, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text
          style={{
            minWidth: 0,
            fontSize: 12,
            lineHeight: 17.4,
            fontWeight: '550',
            numberOfLines: 1,
            color: token('foreground'),
          }}
        >
          {props.provider().name}
        </Text>
        {props.signIn() ? <Pill text="可账号登录" /> : null}
      </View>
      {`${String(props.provider().models.length)}\u00A0个模型`}
    </Button>
  )
}

function ModelsIconButton(props: {
  readonly testID?: string
  readonly name: IconName
  readonly label: string
  readonly disabled: () => boolean
  readonly onPress: () => void
}) {
  const hovered = signal(false)
  const active = () => hovered() && !props.disabled()
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled() }}
      onPress={() => {
        if (!props.disabled()) props.onPress()
      }}
      onMouseEnter={() => {
        if (!props.disabled()) hovered.set(true)
      }}
      onMouseLeave={() => hovered.set(false)}
      style={{
        flexShrink: 0,
        width: 28,
        height: 28,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active() ? token('settings-divider') : 'transparent',
        opacity: props.disabled() ? 0.45 : 1,
      }}
    >
      <Icon name={props.name} color={active() ? token('foreground') : token('muted-foreground')} size={16} />
    </Button>
  )
}

function BlockLabel(props: { readonly text: string }) {
  return (
    <Text
      style={{
        fontSize: 11,
        lineHeight: 15.4,
        fontWeight: '600',
        letterSpacing: 0.44,
        color: token('muted-foreground'),
      }}
    >
      {props.text}
    </Text>
  )
}

function Pill(props: { readonly text: string }) {
  return (
    <View
      style={{
        flexShrink: 0,
        paddingVertical: 1,
        paddingHorizontal: 7,
        borderWidth: hairline(),
        borderColor: token('settings-divider'),
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
      }}
    >
      <Text style={{ fontSize: 10, lineHeight: 14, fontWeight: '500', color: token('muted-foreground') }}>
        {props.text}
      </Text>
    </View>
  )
}

function Notice(props: { readonly text: string }) {
  return (
    <View
      style={{
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: hairline(),
        borderColor: token('card-frame'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('card'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('muted-foreground') }}>{props.text}</Text>
    </View>
  )
}

function NoticeBar(props: { readonly text: string; readonly retryLabel: string; readonly onRetry: () => void }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: hairline(),
        borderColor: token('card-frame'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('card'),
      }}
    >
      <Text style={{ flexShrink: 1, fontSize: 12, lineHeight: 17.4, color: token('muted-foreground') }}>
        {props.text}
      </Text>
      <Button size="xs" variant="secondary" onPress={props.onRetry}>
        {props.retryLabel}
      </Button>
    </View>
  )
}

function ModelsEmpty(props: { readonly text: string }) {
  return (
    <Text
      style={{
        fontSize: 12,
        lineHeight: 17.4,
        paddingVertical: 18,
        paddingHorizontal: 14,
        color: token('muted-foreground'),
      }}
    >
      {props.text}
    </Text>
  )
}

function cardStyle() {
  return {
    flexDirection: 'column' as const,
    overflow: 'hidden' as const,
    borderWidth: hairline(),
    borderColor: token('card-frame'),
    borderRadius: token('radius-lg'),
    borderCurve: 'continuous' as const,
    backgroundColor: token('card'),
  }
}

function hoverLift(): string {
  return token('list-hover')
}

function formatCount(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
