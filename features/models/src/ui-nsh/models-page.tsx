import {
  Button,
  color,
  Icon,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  Switch,
  TextField,
} from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'

/*
 * 模型页（照 Electron 的 models-settings）：
 * 「已配置的模型」卡（搜索 + 刷新 + 可见性开关）与「供应商」卡（可展开的供应商行、添加供应商）。
 * 行几何取自 models-settings.css：行 11/14（紧凑行 8/14）、名称 13/550、附注 12/1.45、分隔线两侧内缩 14。
 */

export interface ModelProviderView {
  readonly id: string
  readonly name: string
  readonly configured: boolean
  readonly custom: boolean
  readonly authKind?: 'api_key' | 'none'
}

export interface ModelEntryView {
  readonly provider: string
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly contextWindow: number | null
  readonly reasoning: boolean
  readonly vision: boolean
}

export interface ModelsPageProps {
  readonly providers: readonly ModelProviderView[]
  readonly models: readonly ModelEntryView[]
  readonly hiddenModels: readonly string[]
  readonly error: string | null
  readonly onSetApiKey: (provider: string, apiKey: string) => void
  readonly onClearApiKey: (provider: string) => void
  readonly onRefresh: () => void
  readonly onVisibilityChange: (alias: string, visible: boolean) => void
}

const COLLAPSED_MODEL_LIMIT = 8

export function ModelsPage(props: ModelsPageProps) {
  const query = signal('')
  const showAll = signal(false)
  const openProvider = signal<string | null>(null)
  const editing = signal<string | null>(null)
  const keyText = signal('')

  const configured = () => new Set(props.providers.filter((provider) => provider.configured).map((p) => p.id))
  const visibleModels = () => {
    const configuredIds = configured()
    return props.models.filter((model) => configuredIds.has(model.provider))
  }
  const filtered = () => {
    const needle = query().trim().toLowerCase()
    if (needle === '') return visibleModels()
    return visibleModels().filter(
      (model) =>
        model.name.toLowerCase().includes(needle) ||
        model.id.toLowerCase().includes(needle) ||
        model.provider.toLowerCase().includes(needle),
    )
  }
  const shown = () => (showAll() || query().trim() !== '' ? filtered() : filtered().slice(0, COLLAPSED_MODEL_LIMIT))
  const modelsOf = (providerId: string) => props.models.filter((model) => model.provider === providerId)
  const unconfigured = () => props.providers.filter((provider) => !provider.configured)

  const toggleProvider = (providerId: string) => {
    openProvider.set(openProvider() === providerId ? null : providerId)
    editing.set(null)
    keyText.set('')
  }

  return (
    <SettingsContent testID="models-page" title="模型">
      <SettingsPage>
        {props.error === null ? null : <NoticeBar text={props.error} />}

        <SettingsGroup title="已配置的模型">
          <View style={{ paddingVertical: 10 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 14,
                paddingBottom: 10,
                borderBottomWidth: 1,
                borderBottomColor: color('card-divider'),
              }}
            >
              <View style={{ flex: 1 }}>
                <TextField
                  testID="models-search"
                  value={query()}
                  placeholder="搜索模型"
                  onChange={(value) => query.set(value)}
                />
              </View>
              <View
                role="button"
                accessibilityLabel="从模型来源刷新元数据"
                onPress={() => props.onRefresh()}
                hoverStyle={{ backgroundColor: color('card-divider') }}
                style={{ width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="RotateCw" color={color('muted-foreground')} size={16} />
              </View>
            </View>

            {shown().length === 0 ? (
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 17.4,
                  color: color('muted-foreground'),
                  paddingVertical: 18,
                  paddingHorizontal: 14,
                }}
              >
                还没有已配置的模型。
              </Text>
            ) : (
              <View>
                <Each of={shown()} key={(model) => `${model.provider}/${model.id}`}>
                  {(model, index) => (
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
                      {index() === 0 ? null : <RowDivider />}
                      <View style={{ flexShrink: 1, gap: 2 }}>
                        <Text
                          style={{ fontSize: 13, lineHeight: 17.55, fontWeight: '550', color: color('foreground') }}
                        >
                          {model().name}
                        </Text>
                        <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
                          {`${model().provider}/${model().id} · ${formatTokens(model().contextWindow)} 上下文`}
                        </Text>
                      </View>
                      <Switch
                        testID={`model-visible-${model().provider}-${model().id}`}
                        size="sm"
                        value={!props.hiddenModels.includes(`${model().provider}/${model().id}`)}
                        accessibilityLabel={`在输入框中显示 ${model().name}`}
                        onChange={(visible) => props.onVisibilityChange(`${model().provider}/${model().id}`, visible)}
                      />
                    </View>
                  )}
                </Each>
              </View>
            )}
          </View>
        </SettingsGroup>

        {visibleModels().length > COLLAPSED_MODEL_LIMIT && query().trim() === '' ? (
          <View
            role="button"
            accessibilityLabel={showAll() ? '收起模型列表' : '查看全部模型'}
            onPress={() => showAll.set(!showAll())}
            style={{ alignSelf: 'flex-start', marginLeft: 14, marginTop: -4 }}
          >
            <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('primary') }}>
              {showAll() ? '收起模型列表' : '查看全部模型'}
            </Text>
          </View>
        ) : null}

        <SettingsGroup
          title="供应商"
          headerAction={
            <Button
              variant="soft"
              size="xs"
              testID="models-add-provider"
              onPress={() => {
                openProvider.set(openProvider() === '__add__' ? null : '__add__')
                editing.set(null)
                keyText.set('')
              }}
            >
              <Icon name="Plus" color={color('foreground')} size={14} />
              <Text>添加供应商</Text>
            </Button>
          }
        >
          {props.providers.length === 0 ? (
            <Text
              style={{
                fontSize: 12,
                lineHeight: 17.4,
                color: color('muted-foreground'),
                paddingVertical: 18,
                paddingHorizontal: 14,
              }}
            >
              还没有供应商，点右上角添加。
            </Text>
          ) : (
            <Each of={props.providers} key={(provider) => provider.id}>
              {(provider, index) => (
                <ProviderRowView
                  provider={provider()}
                  first={index() === 0}
                  modelCount={modelsOf(provider().id).length}
                  open={openProvider() === provider().id}
                  editing={editing() === provider().id}
                  keyText={keyText()}
                  onToggle={() => toggleProvider(provider().id)}
                  onKeyText={(value) => {
                    editing.set(provider().id)
                    keyText.set(value)
                  }}
                  onSave={() => {
                    if (keyText().trim() === '') return
                    props.onSetApiKey(provider().id, keyText().trim())
                    keyText.set('')
                    editing.set(null)
                  }}
                  onClear={() => props.onClearApiKey(provider().id)}
                />
              )}
            </Each>
          )}

          {openProvider() === '__add__' ? (
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: color('card-divider'),
                backgroundColor: color('popover'),
                padding: 14,
                gap: 6,
              }}
            >
              {unconfigured().length === 0 ? (
                <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
                  所有供应商都已配置。
                </Text>
              ) : (
                <Each of={unconfigured()} key={(provider) => provider.id}>
                  {(provider) => (
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
                    >
                      <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>{provider().id}</Text>
                      <Button
                        variant="outline"
                        size="xs"
                        onPress={() => {
                          openProvider.set(provider().id)
                          editing.set(provider().id)
                          keyText.set('')
                        }}
                      >
                        <Text>配置</Text>
                      </Button>
                    </View>
                  )}
                </Each>
              )}
            </View>
          ) : null}
        </SettingsGroup>
      </SettingsPage>
    </SettingsContent>
  )
}

function ProviderRowView(props: {
  readonly provider: ModelProviderView
  readonly first: boolean
  readonly modelCount: number
  readonly open: boolean
  readonly editing: boolean
  readonly keyText: string
  readonly onToggle: () => void
  readonly onKeyText: (value: string) => void
  readonly onSave: () => void
  readonly onClear: () => void
}) {
  return (
    <View style={{ borderTopWidth: props.first ? 0 : 1, borderTopColor: color('card-divider') }}>
      <View
        testID={`provider-${props.provider.id}`}
        role="button"
        onPress={props.onToggle}
        hoverStyle={{ backgroundColor: color('accent') }}
        style={{
          minHeight: 40,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingVertical: 11,
          paddingHorizontal: 14,
        }}
      >
        <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text
            style={{
              fontSize: 13,
              lineHeight: 17.55,
              fontWeight: '550',
              numberOfLines: 1,
              color: color('foreground'),
            }}
          >
            {props.provider.id}
          </Text>
          {props.provider.custom ? <Pill text="自定义" /> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 12, lineHeight: 14.4, color: color('muted-foreground') }}>
            {`${providerMethod(props.provider)} · ${String(props.modelCount)} 个模型`}
          </Text>
          <View
            style={{
              width: 16,
              height: 16,
              alignItems: 'center',
              justifyContent: 'center',
              rotate: props.open ? 180 : 0,
            }}
          >
            <Icon name="ChevronDown" color={color('muted-foreground')} size={16} />
          </View>
        </View>
      </View>
      {props.open ? (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: color('card-divider'),
            backgroundColor: color('popover'),
            padding: 14,
            gap: 8,
          }}
        >
          <TextField
            testID={`provider-key-${props.provider.id}`}
            value={props.editing ? props.keyText : ''}
            placeholder={props.provider.configured ? '已配置，输入新的 API Key 可替换' : '粘贴 API Key'}
            onChange={props.onKeyText}
            onSubmit={props.onSave}
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button
              variant="default"
              size="xs"
              disabled={props.editing ? props.keyText.trim() === '' : true}
              onPress={props.onSave}
            >
              <Text>保存</Text>
            </Button>
            <Button variant="dangerSoft" size="xs" disabled={!props.provider.configured} onPress={props.onClear}>
              <Text>移除供应商</Text>
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  )
}

function NoticeBar(props: { text: string }) {
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: color('card-frame'),
        borderRadius: 10,
        backgroundColor: color('card'),
        paddingVertical: 10,
        paddingHorizontal: 12,
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('destructive') }}>{props.text}</Text>
    </View>
  )
}

function Pill(props: { text: string }) {
  return (
    <View
      style={{
        paddingVertical: 1,
        paddingHorizontal: 7,
        borderWidth: 1,
        borderColor: color('card-divider'),
        borderRadius: 999,
      }}
    >
      <Text style={{ fontSize: 10, lineHeight: 14, fontWeight: '500', color: color('muted-foreground') }}>
        {props.text}
      </Text>
    </View>
  )
}

function RowDivider() {
  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        left: 14,
        right: 14,
        height: 1,
        backgroundColor: color('card-divider'),
        pointerEvents: 'none',
      }}
    />
  )
}

function providerMethod(provider: ModelProviderView): string {
  if (provider.custom) return '自定义'
  return provider.authKind === 'none' ? '账号登录' : 'API Key'
}

function formatTokens(value: number | null): string {
  if (value === null) return '—'
  return value >= 1000 ? `${String(Math.round(value / 1000))}k` : String(value)
}
