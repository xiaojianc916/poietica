import {
  Button,
  color,
  hairline,
  Icon,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSelect,
  Spinner,
  Switch,
  TextField,
} from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'
import type {
  AgentSettingsSession,
  CapabilitiesView,
  SettingDescriptorView,
  SettingGroupView,
} from './agent-settings-session'
import { isVisible, type SettingLookup } from './conditions'

export interface AgentSettingsPageProps {
  readonly session: AgentSettingsSession
  readonly section: 'memory' | 'persona'
}

export function AgentSettingsPage(props: AgentSettingsPageProps) {
  const session = props.session
  const title = props.section === 'memory' ? '记忆' : '个性化'

  effect(() => {
    void session.loadCatalog()
  })

  const groups = () => session.groups()
  const shown = () => (groups() === null ? [] : visibleGroups(groups() ?? [], props.section))

  return (
    <SettingsContent testID={`agent-settings-${props.section}`} title={title}>
      {groups() === null ? (
        <SettingsPage>
          {session.error() === null ? (
            <LoadingState label="正在读取 agent 自己的设置…" />
          ) : (
            <ErrorState message={session.error() ?? ''} onRetry={() => void session.loadCatalog()} />
          )}
        </SettingsPage>
      ) : (
        <SettingsPage>
          {session.error() === null ? null : <ErrorBar message={session.error() ?? ''} />}

          <Each of={shown()} key={(group) => group.id}>
            {(group) => (
              <SettingsGroup title={group().label}>
                <Each of={group().settings} key={(setting) => setting.path}>
                  {(setting, index) => (
                    <SettingsRow
                      label={setting().label}
                      description={setting().description}
                      warning={setting().warning ?? undefined}
                      divided={index() > 0}
                    >
                      <SettingControl
                        entry={setting()}
                        saving={session.saving() === setting().path}
                        onChange={(value) => void session.set(setting().path, value)}
                      />
                    </SettingsRow>
                  )}
                </Each>
              </SettingsGroup>
            )}
          </Each>

          {shown().length === 0 ? (
            <SettingsGroup>
              <SettingsRow description="agent 没有报出这一类设置" label="无可显示的项" />
            </SettingsGroup>
          ) : null}
        </SettingsPage>
      )}
    </SettingsContent>
  )
}

export interface CapabilitiesPageProps {
  readonly session: AgentSettingsSession
}

const RISK: Readonly<Record<keyof CapabilitiesView, { readonly label: string; readonly description: string }>> = {
  computerUse: { label: '电脑操控', description: '让它看屏幕、移动鼠标、敲键盘替你操作这台电脑' },
  browserControl: { label: '浏览器控制', description: '让 agent 用它自带的浏览器打开和操作网页' },
}

const CAPABILITY_NAMES: readonly (keyof CapabilitiesView)[] = ['computerUse', 'browserControl']

export function CapabilitiesPage(props: CapabilitiesPageProps) {
  const session = props.session

  effect(() => {
    void session.loadCapabilities()
  })

  const caps = () => session.capabilities()

  return (
    <SettingsContent testID="agent-settings-capabilities" title="电脑控制">
      <SettingsPage>
        <SettingsGroup title="能力">
          {caps() === null ? (
            <Each of={CAPABILITY_NAMES} key="index">
              {(name, index) => (
                <SettingsRow label={RISK[name()].label} description={RISK[name()].description} divided={index() > 0} />
              )}
            </Each>
          ) : (
            <Each of={CAPABILITY_NAMES} key="index">
              {(name, index) => (
                <SettingsRow label={RISK[name()].label} description={RISK[name()].description} divided={index() > 0}>
                  <Switch
                    testID={`capability-${name()}`}
                    size="sm"
                    value={caps()?.[name()] ?? false}
                    accessibilityLabel={RISK[name()].label}
                    onChange={(enabled) => void session.setCapability(name(), enabled)}
                  />
                </SettingsRow>
              )}
            </Each>
          )}
        </SettingsGroup>
      </SettingsPage>
    </SettingsContent>
  )
}

function settingLookup(groups: readonly SettingGroupView[]): SettingLookup {
  const byPath = new Map<string, unknown>()
  for (const group of groups) for (const setting of group.settings) byPath.set(setting.path, setting.value)
  return (path) => byPath.get(path)
}

function visibleGroups(
  groups: readonly SettingGroupView[],
  section: 'memory' | 'persona',
): readonly SettingGroupView[] {
  const at = settingLookup(groups)
  const out: SettingGroupView[] = []
  for (const group of groups) {
    const settings = group.settings.filter(
      (setting) => setting.section === section && !setting.owned && isVisible(setting.condition, at),
    )
    if (settings.length > 0) out.push({ ...group, settings })
  }
  return out
}

function SettingControl(props: {
  readonly entry: SettingDescriptorView
  readonly saving: boolean
  readonly onChange: (value: unknown) => void
}) {
  const choices = props.entry.options
  if (choices !== null && choices.length > 0) {
    return <ChoiceControl entry={props.entry} choices={choices} onChange={props.onChange} />
  }

  switch (props.entry.type) {
    case 'boolean':
      return (
        <Switch
          testID={`agent-setting-${props.entry.path}`}
          size="sm"
          value={props.entry.value === true}
          disabled={props.saving}
          accessibilityLabel={props.entry.label}
          onChange={(next) => props.onChange(next)}
        />
      )
    case 'number':
      return <NumberControl entry={props.entry} saving={props.saving} onChange={props.onChange} />
    case 'string':
      return <TextControl entry={props.entry} saving={props.saving} onChange={props.onChange} />
    default:
      return null
  }
}

function ChoiceControl(props: {
  readonly entry: SettingDescriptorView
  readonly choices: NonNullable<SettingDescriptorView['options']>
  readonly onChange: (value: unknown) => void
}) {
  const current = () => textOf(props.entry.value)
  const options = () => {
    const labels = props.choices.map((choice) => ({ value: choice.value, label: choice.label }))
    if (current() === '' || labels.some((option) => option.value === current())) return labels
    return [...labels, { value: current(), label: current() }]
  }

  return (
    <SettingsSelect
      testID={`agent-setting-${props.entry.path}`}
      value={current()}
      options={options()}
      accessibilityLabel={props.entry.label}
      onChange={(next) => props.onChange(props.entry.type === 'number' ? Number(next) : next)}
    />
  )
}

function NumberControl(props: {
  readonly entry: SettingDescriptorView
  readonly saving: boolean
  readonly onChange: (value: unknown) => void
}) {
  const draft = signal(textOf(props.entry.value))

  effect(() => {
    draft.set(textOf(props.entry.value))
  })

  const commit = () => {
    const parsed = Number(draft())
    if (draft().trim() !== '' && Number.isFinite(parsed) && parsed !== props.entry.value) props.onChange(parsed)
    else draft.set(textOf(props.entry.value))
  }

  return (
    <View onFocusOut={commit} style={{ width: 190 }}>
      <TextField
        testID={`agent-setting-${props.entry.path}`}
        accessibilityLabel={props.entry.label}
        value={draft()}
        disabled={props.saving}
        onChange={(value) => draft.set(value)}
        onSubmit={commit}
      />
    </View>
  )
}

function TextControl(props: {
  readonly entry: SettingDescriptorView
  readonly saving: boolean
  readonly onChange: (value: unknown) => void
}) {
  if (props.entry.secret) {
    return <SecretControl entry={props.entry} saving={props.saving} onChange={props.onChange} />
  }
  return <PlainTextControl entry={props.entry} saving={props.saving} onChange={props.onChange} />
}

function PlainTextControl(props: {
  readonly entry: SettingDescriptorView
  readonly saving: boolean
  readonly onChange: (value: unknown) => void
}) {
  const draft = signal('')

  const commit = () => {
    if (draft() !== '') {
      props.onChange(draft())
      draft.set('')
    }
  }

  return (
    <View onFocusOut={commit} style={{ width: 190 }}>
      <TextField
        testID={`agent-setting-${props.entry.path}`}
        accessibilityLabel={props.entry.label}
        value={draft()}
        disabled={props.saving}
        placeholder={textOf(props.entry.value) || '未设置'}
        onChange={(value) => draft.set(value)}
        onSubmit={commit}
      />
    </View>
  )
}

function SecretControl(props: {
  readonly entry: SettingDescriptorView
  readonly saving: boolean
  readonly onChange: (value: unknown) => void
}) {
  const draft = signal('')

  return (
    <View style={{ width: 190 }}>
      <TextField
        testID={`agent-setting-${props.entry.path}`}
        accessibilityLabel={props.entry.label}
        value={draft()}
        disabled={props.saving}
        masked
        placeholder={props.entry.hasValue ? '已配置' : '未配置'}
        onChange={(value) => draft.set(value)}
        onSubmit={() => {
          if (draft() === '') return
          props.onChange(draft())
          draft.set('')
        }}
      />
    </View>
  )
}

function LoadingState(props: { readonly label: string }) {
  return (
    <View style={{ minHeight: 128, alignItems: 'center', justifyContent: 'center', paddingVertical: 40 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Spinner size={16} color={color('muted-foreground')} />
        <Text style={{ fontSize: 14, lineHeight: 20, color: color('muted-foreground') }}>{props.label}</Text>
      </View>
    </View>
  )
}

function ErrorState(props: { readonly message: string; readonly onRetry: () => void }) {
  return (
    <View
      style={{
        minHeight: 160,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 40,
        paddingHorizontal: 24,
      }}
    >
      <Icon name="CircleAlert" color={color('destructive')} size={24} />
      <Text
        style={{
          marginTop: 12,
          fontSize: 14,
          lineHeight: 20,
          fontWeight: '600',
          color: color('foreground'),
        }}
      >
        暂时无法完成操作
      </Text>
      <Text
        style={{
          marginTop: 4,
          maxWidth: 384,
          textAlign: 'center',
          fontSize: 12,
          lineHeight: 20,
          color: color('muted-foreground'),
        }}
      >
        {props.message}
      </Text>
      <Button variant="outline" size="sm" onPress={props.onRetry} style={{ marginTop: 16 }}>
        <Text>重试</Text>
      </Button>
    </View>
  )
}

function ErrorBar(props: { readonly message: string }) {
  return (
    <View
      role="alert"
      style={{
        marginBottom: 18,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: hairline(),
        borderColor: color('destructive'),
        borderRadius: 10,
      }}
    >
      <Text style={{ fontSize: 13, lineHeight: 17.5, fontWeight: '550', color: color('destructive') }}>
        暂时无法完成操作
      </Text>
      <Text style={{ marginTop: 2, fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
        {props.message}
      </Text>
    </View>
  )
}

function textOf(value: unknown): string {
  if (value === null || value === undefined) return ''
  return typeof value === 'string' ? value : String(value)
}
