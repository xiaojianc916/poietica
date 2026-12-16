import { Button, color, hairline, Icon, SettingsSelect, TextField } from '@poietica/design-system/nsh'
import { colorScheme, type JSX, signal, Text, View } from 'nsh'
import { SecretInput } from './models-auth'
import type { ModelsSession } from './models-session'
import {
  defaultModelOf,
  draftFromModel,
  emptyModel,
  type ModelDescriptor,
  type ModelDraft,
  type ModelProvider,
  PROVIDER_TYPES,
  providerDetailsOf,
  validateModels,
} from './models-view'

/*
 * 自定义服务商表单与模型列表编辑器（照 features/models/src/ui/models-settings.tsx 的
 * ProviderForm / ModelListEditor / Field）：名称 / Base URL / API 格式 / API Key 四栏 + 三列模型表。
 */

export interface ProviderFormCurrent {
  readonly provider: ModelProvider
  readonly models: readonly ModelDescriptor[]
}

export interface ProviderFormProps {
  readonly session: ModelsSession
  readonly current?: ProviderFormCurrent
  readonly disabled: () => boolean
  readonly onSaved: (id: string) => void
  readonly onRemove?: () => void
  readonly onCancel?: () => void
  readonly run: (action: () => Promise<void>) => Promise<boolean>
}

export function ProviderForm(props: ProviderFormProps) {
  const name = signal(props.current?.provider.id ?? '')
  const providerType = signal(props.current?.provider.wireType ?? 'openai')
  const apiKey = signal('')
  const baseUrl = signal(props.current?.provider.baseUrl ?? '')
  const models = signal<readonly ModelDraft[]>(
    props.current === undefined
      ? [emptyModel()]
      : props.current.models.map((model) => draftFromModel(model, props.current?.provider.id ?? '')),
  )
  const message = signal<string | null>(null)

  const updateModel = (key: string, change: Partial<ModelDraft>) => {
    models.update((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)))
  }
  const addModel = () => models.update((list) => [...list, emptyModel()])
  const removeModel = (key: string) => models.update((list) => list.filter((item) => item.key !== key))

  const submit = async () => {
    if (props.disabled()) return
    const providerId = name().trim()
    const validation = validateModels(models())
    if (providerId === '') {
      message.set('请填写供应商名称。')
      return
    }
    if (!validation.ok) {
      message.set(validation.message)
      return
    }
    const details = providerDetailsOf(
      providerType(),
      validation.models,
      defaultModelOf(validation.models, props.current),
      baseUrl(),
    )
    const currentId = props.current?.provider.id
    const ok = await props.run(() =>
      props.session.saveCustomProvider({
        currentId,
        providerId,
        providerType: details.providerType,
        baseUrl: details.baseUrl,
        models: details.models,
        apiKey: apiKey().trim(),
      }),
    )
    if (ok) props.onSaved(providerId)
  }

  const selectOptions = PROVIDER_TYPES.map((entry) => ({ value: entry.value, label: entry.label }))

  return (
    <View style={{ minHeight: 0, flex: 1 }}>
      <Field label="名称">
        <TextField
          testID="provider-form-name"
          value={name()}
          placeholder="my-provider"
          onChange={(value) => name.set(value)}
        />
      </Field>
      <Field label="Base URL">
        <TextField
          testID="provider-form-base-url"
          value={baseUrl()}
          placeholder="https://api.example.com/v1"
          onChange={(value) => baseUrl.set(value)}
        />
      </Field>
      <Field label="API 格式">
        <SettingsSelect
          testID="provider-form-protocol"
          value={providerType()}
          options={selectOptions}
          accessibilityLabel="API 格式"
          style={{ width: '100%', height: 28 }}
          onChange={(value) => providerType.set(value)}
        />
      </Field>
      <Field label="API Key">
        <SecretInput
          value={apiKey()}
          placeholder={props.current?.provider.hasApiKey === true ? '留空保留现有 Key' : '输入 key...'}
          accessibilityLabel="API Key"
          onChange={(value) => apiKey.set(value)}
        />
      </Field>
      <ModelListEditor
        models={models}
        disabled={props.disabled}
        message={message}
        onUpdate={updateModel}
        onAdd={addModel}
        onRemove={removeModel}
        onRemoveProvider={props.onRemove}
        onCancel={props.onCancel}
        onSubmit={() => void submit()}
      />
    </View>
  )
}

function Field(props: { readonly label: string; readonly children: JSX.Element }) {
  return (
    <View style={{ flexDirection: 'column', gap: 6, paddingVertical: 7 }}>
      <Text style={{ fontSize: 11, lineHeight: 15.4, fontWeight: '550', color: color('muted-foreground') }}>
        {props.label}
      </Text>
      <View style={{ display: 'flex', width: '100%' }}>{props.children}</View>
    </View>
  )
}

function ModelListEditor(props: {
  readonly models: () => readonly ModelDraft[]
  readonly disabled: () => boolean
  readonly message: () => string | null
  readonly onUpdate: (key: string, change: Partial<ModelDraft>) => void
  readonly onAdd: () => void
  readonly onRemove: (key: string) => void
  readonly onRemoveProvider?: () => void
  readonly onCancel?: () => void
  readonly onSubmit: () => void
}) {
  const gridStyle = {
    display: 'grid' as const,
    gridTemplateColumns: 'minmax(0, 1fr) 140px minmax(0, 1fr) 36px',
    alignItems: 'center' as const,
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  }
  return (
    <View style={{ minHeight: 0, flex: 1, flexDirection: 'column', gap: 8, marginTop: 10 }}>
      <Text
        style={{
          fontSize: 11,
          lineHeight: 15.4,
          fontWeight: '600',
          letterSpacing: 0.44,
          color: color('muted-foreground'),
        }}
      >
        模型
        <Text style={{ color: color('destructive') }}>*</Text>
      </Text>
      <View
        style={{
          flexDirection: 'column',
          overflow: 'hidden',
          borderWidth: hairline(),
          borderColor: color('settings-divider'),
          borderRadius: 10,
          backgroundColor: colorScheme() === 'dark' ? color('card') : color('popover'),
        }}
      >
        <View
          style={{
            ...gridStyle,
            borderBottomWidth: hairline(),
            borderBottomColor: color('settings-divider'),
            backgroundColor: color('sunken'),
          }}
        >
          <Text style={{ fontSize: 11, lineHeight: 15.4, fontWeight: '550', color: color('muted-foreground') }}>
            模型 ID
            <Text style={{ color: color('destructive') }}>*</Text>
          </Text>
          <Text style={{ fontSize: 11, lineHeight: 15.4, fontWeight: '550', color: color('muted-foreground') }}>
            上下文
            <Text style={{ color: color('destructive') }}>*</Text>
          </Text>
          <Text style={{ fontSize: 11, lineHeight: 15.4, fontWeight: '550', color: color('muted-foreground') }}>
            显示名
          </Text>
          <View />
        </View>
        <Each of={props.models()} key={(model) => model.key}>
          {(model, index) => {
            const name = () => model().model.trim() || `模型 ${String(index() + 1)}`
            return (
              <View
                style={{
                  ...gridStyle,
                  ...(index() > 0 ? { borderTopWidth: hairline(), borderTopColor: color('settings-divider') } : {}),
                }}
              >
                <TextField
                  value={model().model}
                  placeholder="模型 ID"
                  accessibilityLabel={`${name()} ID`}
                  style={{ minWidth: 0 }}
                  onChange={(value) => props.onUpdate(model().key, { model: value })}
                />
                <TextField
                  value={model().maxContextSize}
                  placeholder="上下文"
                  accessibilityLabel={`${name()}上下文长度`}
                  style={{ minWidth: 0 }}
                  onChange={(value) => props.onUpdate(model().key, { maxContextSize: value })}
                />
                <TextField
                  value={model().displayName}
                  placeholder="可选"
                  accessibilityLabel={`${name()}显示名`}
                  style={{ minWidth: 0 }}
                  onChange={(value) => props.onUpdate(model().key, { displayName: value })}
                />
                <RemoveButton
                  label={`删除${name()}`}
                  disabled={() => props.models().length === 1 || props.disabled()}
                  onPress={() => props.onRemove(model().key)}
                />
              </View>
            )
          }}
        </Each>
      </View>
      <View style={{ display: 'flex' }}>
        <Button size="xs" variant="soft" style={{ gap: 6 }} disabled={props.disabled()} onPress={props.onAdd}>
          <Icon name="Plus" color={color('foreground')} size={14} />
          <Text>添加模型</Text>
        </Button>
      </View>
      <Text
        accessibilityLiveRegion="polite"
        style={{
          fontSize: 11,
          lineHeight: 15.4,
          numberOfLines: 1,
          color: color('muted-foreground'),
        }}
      >
        {props.message() ?? ''}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          marginTop: 4,
          paddingTop: 10,
          borderTopWidth: hairline(),
          borderTopColor: color('settings-divider'),
        }}
      >
        {props.onRemoveProvider === undefined ? null : (
          <Button size="xs" variant="dangerSoft" disabled={props.disabled()} onPress={props.onRemoveProvider}>
            <Text>删除供应商</Text>
          </Button>
        )}
        <View style={{ flex: 1 }} />
        {props.disabled() ? (
          <View style={{ animationName: 'spin', animationDuration: 800, animationIterationCount: 'infinite' }}>
            <Icon name="LoaderCircle" color={color('muted-foreground')} size={14} />
          </View>
        ) : null}
        {props.onCancel === undefined ? null : (
          <Button size="xs" variant="ghost" disabled={props.disabled()} onPress={props.onCancel}>
            <Text>取消</Text>
          </Button>
        )}
        <Button
          testID="provider-form-submit"
          size="xs"
          variant="soft"
          disabled={props.disabled()}
          onPress={props.onSubmit}
        >
          <Text>{props.disabled() ? '正在保存…' : props.onRemoveProvider === undefined ? '添加供应商' : '保存'}</Text>
        </Button>
      </View>
    </View>
  )
}

export function RemoveButton(props: {
  readonly label: string
  readonly disabled: () => boolean
  readonly onPress: () => void
}) {
  const hovered = signal(false)
  const active = () => hovered() && !props.disabled()
  return (
    <View
      role="button"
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
        width: 28,
        height: 28,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active() ? color('settings-divider') : 'transparent',
        opacity: props.disabled() ? 0.45 : 1,
      }}
    >
      <Icon name="Trash2" color={active() ? color('foreground') : color('muted-foreground')} size={16} />
    </View>
  )
}
