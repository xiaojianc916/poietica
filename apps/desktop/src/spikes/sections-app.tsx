import { ModelRolesGroup, ModelRolesSession, type ModelRoleView } from '@poietica/feature-models/ui-nsh/roles'
import { PythonKernelGroup, PythonSession } from '@poietica/feature-python/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 通用页的两组贡献夹具：模型角色（默认 + 按用途指定）与 Python 运行时。
 */

const ROLES = [
  {
    role: 'default',
    name: '默认模型',
    description: null,
    section: 'chat',
    selector: 'deepseek/deepseek-v4',
    candidates: [
      { selector: 'deepseek/deepseek-v4', label: 'DeepSeek V4' },
      { selector: 'anthropic/claude-sonnet', label: 'Claude Sonnet' },
    ],
    fallback: { kind: 'auto', model: null },
  },
  {
    role: 'smol',
    name: '快速任务',
    description: '用于标题、摘要这类小活',
    section: 'chat',
    selector: null,
    candidates: [{ selector: 'deepseek/deepseek-v4', label: 'DeepSeek V4' }],
    fallback: { kind: 'role', role: 'default' },
  },
  {
    role: 'vision',
    name: '视觉',
    description: '看图时用',
    section: 'kind',
    selector: null,
    candidates: [{ selector: 'anthropic/claude-sonnet', label: 'Claude Sonnet' }],
    fallback: { kind: 'auto', model: 'DeepSeek V4' },
  },
] as const

class FixtureCore {
  readonly roles = signal<readonly ModelRoleView[]>(ROLES.map((role) => ({ ...role })))
  readonly python = signal<{
    state: 'absent' | 'outdated' | 'downloading' | 'installing' | 'ready' | 'failed'
    progress: number | null
    version: string | null
    interpreter: string | null
    error: { code: string; message: string } | null
  }>({ state: 'absent', progress: null, version: null, interpreter: null, error: null })
  readonly lastSet = signal('')

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'models.roles') return { roles: this.roles() } as T
    if (method === 'models.setRole') {
      const change = params as { role: string; selector: string | null }
      this.roles.set(
        this.roles().map((role) => (role.role === change.role ? { ...role, selector: change.selector } : role)),
      )
      this.lastSet.set(`${change.role}=${change.selector ?? 'null'}`)
      return {} as T
    }
    if (method === 'python.status') return this.python() as T
    if (method === 'python.install') {
      this.python.set({
        state: 'ready',
        progress: null,
        version: '3.15.2',
        interpreter: 'C:\\Python315\\python.exe',
        error: null,
      })
      return this.python() as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

/* 会话在模块层建一次：在组件体里 new 会在每次重渲染时换一个新会话，信号回到 null，页面永远停在加载态。 */
const core = new FixtureCore()
const roles = new ModelRolesSession(core)
const python = new PythonSession(core)

function SectionsApp() {
  effect(() => () => {
    roles.dispose()
    python.dispose()
  })
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 760, height: 800 }} restoreBounds={false}>
      <View style={{ width: 760, height: 800, padding: 20, gap: 24 }}>
        <ModelRolesGroup session={roles} />
        <PythonKernelGroup session={python} />
        <Text testID="fixture-last-set" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
          {core.lastSet()}
        </Text>
        <Text testID="fixture-roles" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
          {`roles=${String(roles.roles()?.length ?? -1)} others=${String(
            (roles.roles() ?? []).filter(
              (r) => r.role !== 'default' && (r.selector !== null || r.candidates.length > 0),
            ).length,
          )}`}
        </Text>
        <View
          testID="fixture-python-busy"
          role="button"
          accessibilityLabel="python busy"
          onPress={() =>
            core.python.set({
              state: 'downloading',
              progress: null,
              version: null,
              interpreter: null,
              error: null,
            })
          }
          style={{ height: 24, width: 140, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>python busy</Text>
        </View>
      </View>
    </Window>
  )
}

mount(SectionsApp)
