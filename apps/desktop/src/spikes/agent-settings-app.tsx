import { AgentSettingsPage, CapabilitiesPage } from '@poietica/feature-agent-settings/ui-nsh'
import {
  AgentSettingsSession,
  type CapabilitiesView,
  type SettingDescriptorView,
  type SettingGroupView,
} from '@poietica/feature-agent-settings/ui-nsh/session'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * agent 设置三页夹具：一份固定目录（记忆 / 个性化 / 含一条 owned 的组）+ 两个能力开关，不走 Core。
 * 底部一条调试行记最后一次写入，给测试看。
 */

function setting(
  fields: Partial<SettingDescriptorView> & Pick<SettingDescriptorView, 'path' | 'label'>,
): SettingDescriptorView {
  return {
    group: 'g',
    groupLabel: 'G',
    description: '',
    type: 'string',
    options: null,
    value: null,
    defaultValue: null,
    warning: null,
    condition: null,
    owned: false,
    section: 'memory',
    secret: false,
    hasValue: false,
    ...fields,
  }
}

function catalog(): SettingGroupView[] {
  return [
    {
      id: 'memory',
      label: '记忆',
      settings: [
        setting({
          path: 'memory.backend',
          label: '记忆后端',
          description: '用哪一套记忆服务',
          type: 'enum',
          options: [
            { value: 'mnemopi', label: 'mnemopi', description: null },
            { value: 'hindsight', label: 'hindsight', description: null },
          ],
          value: 'mnemopi',
        }),
        setting({
          path: 'memory.enabled',
          label: '启用记忆',
          description: '跨对话记住事实',
          type: 'boolean',
          value: true,
        }),
        setting({ path: 'memory.topK', label: '召回条数', description: '每轮带进多少条', type: 'number', value: 6 }),
        setting({ path: 'memory.key', label: '记忆凭据', description: '远端记忆的钥匙', secret: true, hasValue: true }),
        setting({ path: 'memory.hidden', label: '别处的记忆开关', owned: true, type: 'boolean', value: false }),
        setting({
          path: 'memory.conditional',
          label: '回溯索引',
          description: '仅 hindsight 后端可用',
          condition: 'hindsightActive',
          type: 'boolean',
          value: false,
        }),
      ],
    },
    {
      id: 'persona',
      label: '个性化',
      settings: [
        setting({ path: 'persona.tone', label: '语气', description: '回复的口吻', value: '友好', section: 'persona' }),
      ],
    },
    {
      id: 'cli',
      label: '命令行',
      settings: [setting({ path: 'cli.vim', label: 'vim 键位', owned: true, type: 'boolean', value: false })],
    },
  ]
}

class FixtureCore {
  groups = catalog()
  caps: CapabilitiesView = { computerUse: false, browserControl: true }
  readonly #report: (text: string) => void

  constructor(report: (text: string) => void) {
    this.#report = report
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'agentSettings.catalog') return { groups: this.groups } as T
    if (method === 'agentSettings.capabilities') return this.caps as T
    if (method === 'agentSettings.setCapability') {
      const change = params as { name: keyof CapabilitiesView; enabled: boolean }
      this.caps = { ...this.caps, [change.name]: change.enabled }
      this.#report(`${change.name}=${String(change.enabled)}`)
      return this.caps as T
    }
    if (method === 'agentSettings.set') {
      const change = params as { path: string; value: unknown }
      this.groups = this.groups.map((group) => ({
        ...group,
        settings: group.settings.map((entry) =>
          entry.path === change.path ? { ...entry, value: change.value } : entry,
        ),
      }))
      const next = this.groups.flatMap((group) => group.settings).find((entry) => entry.path === change.path)
      this.#report(`${change.path}=${String(change.value)}`)
      return next as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

type Page = 'memory' | 'persona' | 'caps'

function AgentSettingsApp() {
  const lastSet = signal('')
  const core = new FixtureCore((text) => lastSet.set(text))
  const session = new AgentSettingsSession(core)
  const page = signal<Page>('memory')
  effect(() => () => session.dispose())
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 800, height: 800 }} restoreBounds={false}>
      <View style={{ width: 800, height: 800, flexDirection: 'column' }}>
        <View style={{ height: 32, flexDirection: 'row', gap: 8, paddingHorizontal: 8, alignItems: 'center' }}>
          <Tab testID="fixture-tab-memory" label="记忆" onPress={() => page.set('memory')} />
          <Tab testID="fixture-tab-persona" label="个性化" onPress={() => page.set('persona')} />
          <Tab testID="fixture-tab-caps" label="电脑控制" onPress={() => page.set('caps')} />
          <Text testID="fixture-last-set" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {lastSet()}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          {page() === 'memory' ? (
            <AgentSettingsPage session={session} section="memory" />
          ) : page() === 'persona' ? (
            <AgentSettingsPage session={session} section="persona" />
          ) : (
            <CapabilitiesPage session={session} />
          )}
        </View>
      </View>
    </Window>
  )
}

function Tab(props: { testID: string; label: string; onPress: () => void }) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{
        height: 24,
        paddingHorizontal: 8,
        justifyContent: 'center',
        borderRadius: 6,
        backgroundColor: '#eeeeee',
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16 }}>{props.label}</Text>
    </View>
  )
}

mount(AgentSettingsApp)
