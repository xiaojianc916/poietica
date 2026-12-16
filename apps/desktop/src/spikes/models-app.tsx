import { ModelsPage } from '@poietica/feature-models/ui-nsh'
import { ModelsSession } from '@poietica/feature-models/ui-nsh/session'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 模型页夹具：走真实 ModelsPage 与 ModelsSession，Core 替身只回固定服务商/模型目录。
 * 覆盖：已配置模型列表与可见性开关、供应商折叠面板（自定义表单 / 内置认证）、添加供应商与目录列表。
 */

const PROVIDERS = [
  {
    id: 'magpie-workbuddy',
    name: 'magpie-workbuddy',
    configured: true,
    custom: true,
    authKind: 'api_key' as const,
    docsUrl: null,
    api: 'openai-completions',
    baseUrl: 'http://127.0.0.1:3425/v1',
  },
  {
    id: 'workbuddy',
    name: 'workbuddy',
    configured: true,
    custom: true,
    authKind: 'none' as const,
    docsUrl: null,
    api: 'openai-completions',
    baseUrl: 'http://127.0.0.1:64929/v1',
  },
  {
    id: 'anthropic',
    name: 'anthropic',
    configured: false,
    custom: false,
    authKind: 'api_key' as const,
    docsUrl: null,
    api: null,
    baseUrl: null,
  },
]

const MODELS = [
  {
    provider: 'magpie-workbuddy',
    id: 'workbuddy/deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash (WorkBuddy)',
    enabled: true,
    contextWindow: 1_000_000,
    reasoning: true,
    vision: true,
  },
  {
    provider: 'workbuddy',
    id: 'fast-model',
    name: '快速',
    enabled: true,
    contextWindow: 300_000,
    reasoning: true,
    vision: true,
  },
  {
    provider: 'workbuddy',
    id: 'balanced-model',
    name: '均衡',
    enabled: true,
    contextWindow: 300_000,
    reasoning: true,
    vision: true,
  },
  {
    provider: 'workbuddy',
    id: 'deep-model',
    name: '极致',
    enabled: true,
    contextWindow: 300_000,
    reasoning: true,
    vision: true,
  },
  {
    provider: 'workbuddy',
    id: 'hy4std',
    name: 'Hy4',
    enabled: true,
    contextWindow: 960_000,
    reasoning: true,
    vision: true,
  },
  {
    provider: 'workbuddy',
    id: 'hy4flash-free',
    name: 'Hy4 flash',
    enabled: true,
    contextWindow: 960_000,
    reasoning: true,
    vision: true,
  },
  {
    provider: 'workbuddy',
    id: 'hy4flash',
    name: 'Hy4 flash (hy4flash)',
    enabled: true,
    contextWindow: 960_000,
    reasoning: true,
    vision: true,
  },
  {
    provider: 'workbuddy',
    id: 'minimax-m4',
    name: 'MiniMax-M4',
    enabled: true,
    contextWindow: 1_000_000,
    reasoning: true,
    vision: true,
  },
  {
    provider: 'workbuddy',
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek-V4.1-Flash',
    enabled: true,
    contextWindow: 1_000_000,
    reasoning: true,
    vision: true,
  },
  {
    provider: 'anthropic',
    id: 'claude-sonnet-4',
    name: 'Claude Sonnet 4',
    enabled: true,
    contextWindow: 200_000,
    reasoning: true,
    vision: true,
  },
]

const LOGINS = [
  {
    id: 'claude',
    name: 'Claude',
    provider: 'anthropic',
    available: true,
    authenticated: false,
    account: null,
    issuesApiKey: false,
  },
]

class FixtureCore {
  readonly calls = signal<readonly string[]>([])
  readonly providers = signal([...PROVIDERS])
  readonly models = signal([...MODELS])
  readonly logins = signal([...LOGINS])

  private record(entry: string): void {
    this.calls.update((list) => [...list, entry])
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    switch (method) {
      case 'models.providers':
        return { providers: this.providers() } as T
      case 'models.catalog':
        return { models: this.models() } as T
      case 'models.loginProviders':
        return { providers: this.logins() } as T
      case 'models.setApiKey': {
        const change = params as { provider: string; apiKey: string }
        this.record(`setApiKey:${change.provider}:${change.apiKey}`)
        this.providers.update((list) =>
          list.map((provider) => (provider.id === change.provider ? { ...provider, configured: true } : provider)),
        )
        return {} as T
      }
      case 'models.clearApiKey': {
        const change = params as { provider: string }
        this.record(`clearApiKey:${change.provider}`)
        this.providers.update((list) =>
          list.map((provider) => (provider.id === change.provider ? { ...provider, configured: false } : provider)),
        )
        return {} as T
      }
      case 'models.logout': {
        const change = params as { provider: string }
        this.record(`logout:${change.provider}`)
        return {} as T
      }
      case 'models.upsertCustomProvider': {
        const def = params as {
          id: string
          api: string
          baseUrl: string
          models: readonly {
            id: string
            name: string
            contextWindow: number
            reasoning: boolean
            vision: boolean
          }[]
        }
        this.record(`upsert:${def.id}:${def.models.map((model) => model.id).join(',')}`)
        const saved = {
          id: def.id,
          name: def.id,
          configured: true,
          custom: true,
          authKind: 'api_key' as const,
          docsUrl: null,
          api: def.api,
          baseUrl: def.baseUrl,
        }
        this.providers.update((list) =>
          list.some((provider) => provider.id === def.id)
            ? list.map((provider) => (provider.id === def.id ? saved : provider))
            : [...list, saved],
        )
        this.models.update((list) => [
          ...list.filter((model) => model.provider !== def.id),
          ...def.models.map((model) => ({
            provider: def.id,
            id: model.id,
            name: model.name,
            enabled: true,
            contextWindow: model.contextWindow,
            reasoning: model.reasoning,
            vision: model.vision,
          })),
        ])
        return {} as T
      }
      case 'models.startLogin': {
        const change = params as { providerId: string }
        this.record(`startLogin:${change.providerId}`)
        return { loginId: 'login-1' } as T
      }
      case 'models.answerLogin': {
        const change = params as { loginId: string; promptId: string; value: string }
        this.record(`answer:${change.loginId}:${change.promptId}:${change.value}`)
        return {} as T
      }
      case 'models.cancelLogin': {
        const change = params as { loginId: string }
        this.record(`cancelLogin:${change.loginId}`)
        return {} as T
      }
      case 'models.removeCustomProvider': {
        const change = params as { providerId: string }
        this.record(`remove:${change.providerId}`)
        this.providers.update((list) => list.filter((provider) => provider.id !== change.providerId))
        this.models.update((list) => list.filter((model) => model.provider !== change.providerId))
        return {} as T
      }
      default:
        throw new Error(`fixture core: ${method}`)
    }
  }
}

const core = new FixtureCore()
const session = new ModelsSession(core)
const hidden = signal<readonly string[]>([])

function ModelsApp() {
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 800, height: 900 }} restoreBounds={false}>
      <View style={{ width: 800, height: 900, flexDirection: 'column' }}>
        <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8 }}>
          <Text testID="fixture-hidden" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {`hidden=${hidden().join(',')}`}
          </Text>
          <Text testID="fixture-calls" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.calls().join('|')}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <ModelsPage
            session={session}
            hiddenModels={() => hidden()}
            providerOrder={() => []}
            onVisibilityChange={(alias, visible) => {
              hidden.update((list) =>
                visible ? list.filter((item) => item !== alias) : [...new Set([...list, alias])].sort(),
              )
            }}
          />
        </View>
      </View>
    </Window>
  )
}

mount(ModelsApp)
