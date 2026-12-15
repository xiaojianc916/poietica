import { type SkillInfoView, SkillsPage, SkillsSession } from '@poietica/feature-extensions/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 技能页夹具：三条不同来源的技能（内置 / 本机 / 项目），本机那条可停用与移除。
 */

const SKILLS = [
  {
    id: 'builtin-review',
    name: '代码审查',
    description: '按清单逐条过一遍改动',
    source: 'builtin',
    enabled: true,
    path: 'C:\builtin\reviewSKILL.md',
  },
  {
    id: 'user-notes',
    name: '我的笔记',
    description: '',
    source: 'user',
    enabled: true,
    path: 'C:skills\notesSKILL.md',
  },
  {
    id: 'project-deploy',
    name: '部署流程',
    description: '本仓库的发布步骤',
    source: 'project',
    enabled: false,
    path: 'D:\repo.skillsdeploySKILL.md',
  },
] as const

class FixtureCore {
  readonly rows = signal<readonly SkillInfoView[]>(SKILLS.map((skill) => ({ ...skill })))
  readonly removed = signal('')
  readonly enabledChange = signal('')

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'skills.list') return { skills: this.rows() } as T
    if (method === 'skills.setEnabled') {
      const change = params as { skillId: string; enabled: boolean }
      this.enabledChange.set(`${change.skillId}=${String(change.enabled)}`)
      this.rows.set(this.rows().map((row) => (row.id === change.skillId ? { ...row, enabled: change.enabled } : row)))
      return {} as T
    }
    if (method === 'skills.remove') {
      const change = params as { skillId: string }
      this.removed.set(change.skillId)
      this.rows.set(this.rows().filter((row) => row.id !== change.skillId))
      return {} as T
    }
    if (method === 'skills.read') {
      return { markdown: '# 我的笔记\n\n- 第一条\n- 第二条' } as T
    }
    if (method === 'skills.install') {
      return SKILLS[1] as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

const core = new FixtureCore()
const session = new SkillsSession(core)

function SkillsApp() {
  const installRequest = signal<{ readonly id: number; readonly kind: 'directory' | 'zip' } | null>(null)
  let nextRequest = 0
  const request = (kind: 'directory' | 'zip'): void => {
    nextRequest += 1
    installRequest.set({ id: nextRequest, kind })
  }
  effect(() => () => session.dispose())
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 800, height: 900 }} restoreBounds={false}>
      <View style={{ width: 800, height: 900, flexDirection: 'column' }}>
        <View style={{ height: 32, flexDirection: 'row', gap: 8, paddingHorizontal: 8, alignItems: 'center' }}>
          <Text testID="fixture-removed" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.removed()}
          </Text>
          <Text testID="fixture-enabled" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.enabledChange()}
          </Text>
          <View
            testID="skills-request-directory"
            role="button"
            onPress={() => request('directory')}
            style={{ height: 22, width: 100, backgroundColor: '#e8e8e8ff' }}
          >
            <Text style={{ fontSize: 11 }}>请求文件夹安装</Text>
          </View>
          <View
            testID="skills-request-zip"
            role="button"
            onPress={() => request('zip')}
            style={{ height: 22, width: 100, backgroundColor: '#e8e8e8ff' }}
          >
            <Text style={{ fontSize: 11 }}>请求 zip 安装</Text>
          </View>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <SkillsPage
            session={session}
            pickZip={async () => 'C:skillspack.zip'}
            installRequest={() => installRequest()}
            onInstallRequestConsumed={(id) => {
              if (installRequest()?.id === id) installRequest.set(null)
            }}
          />
        </View>
      </View>
    </Window>
  )
}

mount(SkillsApp)
