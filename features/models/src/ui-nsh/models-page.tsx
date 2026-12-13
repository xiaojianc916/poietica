import {
  AppMenu,
  AppMenuItem,
  Button,
  color,
  Icon,
  Page,
  points,
  Section,
  SettingRow,
  Switch,
  TextField,
} from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'

/*
 * 模型页：服务商（配置 API Key / 清除）与模型目录（启用开关）。
 * 视图只拿外壳传来的表，不发请求：方法由宿主装配层注入，页面本身不认 RPC。
 */

export interface ModelProviderView {
  readonly id: string
  readonly name: string
  readonly configured: boolean
  readonly custom: boolean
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
  readonly defaultModel: { readonly provider: string; readonly id: string } | null
  readonly error: string | null
  readonly onSetDefault: (provider: string, model: string) => void
  readonly onSetApiKey: (provider: string, apiKey: string) => void
  readonly onClearApiKey: (provider: string) => void
  readonly onSetEnabled: (provider: string, model: string, enabled: boolean) => void
}

export function ModelsPage(props: ModelsPageProps) {
  const editing = signal<string | null>(null)
  const keyText = signal('')
  const enabled = () => props.models.filter((model) => model.enabled)
  const defaultName = () => {
    const held = props.defaultModel
    if (held === null) return '未选择'
    const found = props.models.find((model) => model.provider === held.provider && model.id === held.id)
    return found?.name ?? `${held.provider}/${held.id}`
  }

  return (
    <Page testID="models-page" title="模型" subtitle={`${String(props.providers.length)} 家服务商`}>
      <View style={{ gap: 20 }}>
        {props.error === null ? null : (
          <Text style={{ fontSize: 12, lineHeight: 18, color: color('destructive') }}>{props.error}</Text>
        )}

        <Section title="默认">
          <SettingRow title="默认模型" description="新对话先用这一只" last>
            <AppMenu
              testID="models-default-menu"
              trigger={
                <View
                  role="button"
                  accessibilityLabel="选择默认模型"
                  hoverStyle={{ backgroundColor: color('accent') }}
                  style={{
                    height: 26,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 8,
                    borderWidth: 1,
                    borderColor: color('input-border'),
                    borderRadius: points('radius-md'),
                  }}
                >
                  <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>{defaultName()}</Text>
                  <Icon name="ChevronDown" color={color('muted-foreground')} size={14} />
                </View>
              }
            >
              <Each of={enabled()} key={(model) => `${model.provider}/${model.id}`}>
                {(model) => (
                  <AppMenuItem onSelect={() => props.onSetDefault(model().provider, model().id)}>
                    <Icon name="Cpu" color={color('muted-foreground')} size={14} />
                    <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>{model().name}</Text>
                  </AppMenuItem>
                )}
              </Each>
            </AppMenu>
          </SettingRow>
        </Section>

        <Section title="服务商">
          <Each of={props.providers} key={(provider) => provider.id}>
            {(provider) => (
              <View>
                <SettingRow
                  title={provider().name}
                  description={provider().custom ? '自定义服务商' : provider().configured ? '已配置' : '未配置'}
                >
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    <Button
                      variant="outline"
                      size="xs"
                      onPress={() => {
                        editing.set(provider().id)
                        keyText.set('')
                      }}
                    >
                      <Text>配置</Text>
                    </Button>
                    {provider().configured ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        onPress={() => props.onClearApiKey(provider().id)}
                        accessibilityLabel={`清除 ${provider().name} 的 API Key`}
                      >
                        <Text>清除</Text>
                      </Button>
                    ) : null}
                  </View>
                </SettingRow>
                {editing() !== provider().id ? null : (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      paddingHorizontal: 14,
                      paddingBottom: 10,
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <TextField
                        testID={`models-key-${provider().id}`}
                        value={keyText()}
                        placeholder="粘贴 API Key"
                        onChange={(value) => keyText.set(value)}
                        onSubmit={() => {
                          if (keyText().trim() === '') return
                          props.onSetApiKey(provider().id, keyText().trim())
                          editing.set(null)
                          keyText.set('')
                        }}
                      />
                    </View>
                    <Button
                      variant="default"
                      size="xs"
                      disabled={keyText().trim() === ''}
                      onPress={() => {
                        props.onSetApiKey(provider().id, keyText().trim())
                        editing.set(null)
                        keyText.set('')
                      }}
                    >
                      <Text>保存</Text>
                    </Button>
                    <Button variant="ghost" size="xs" onPress={() => editing.set(null)}>
                      <Text>取消</Text>
                    </Button>
                  </View>
                )}
              </View>
            )}
          </Each>
        </Section>

        <Section title={`模型（${String(props.models.length)}）`}>
          <Each of={props.models} key={(model) => `${model.provider}/${model.id}`}>
            {(model) => (
              <SettingRow title={model().name} description={modelDescription(model())}>
                <Switch
                  testID={`model-enabled-${model().provider}-${model().id}`}
                  size="sm"
                  value={model().enabled}
                  accessibilityLabel={`${model().name} 启用`}
                  onChange={(enabled) => props.onSetEnabled(model().provider, model().id, enabled)}
                />
              </SettingRow>
            )}
          </Each>
        </Section>
      </View>
    </Page>
  )
}

function modelDescription(model: ModelEntryView): string {
  const parts = [model.provider]
  if (model.contextWindow !== null) parts.push(`${String(Math.round(model.contextWindow / 1000))}k 上下文`)
  if (model.reasoning) parts.push('思考')
  if (model.vision) parts.push('视觉')
  return parts.join(' · ')
}
