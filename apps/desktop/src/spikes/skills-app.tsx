import { SkillDocumentPane, type SkillInfoView, SkillsPage, SkillsSession } from '@poietica/feature-extensions/ui-nsh'
import { WindowShell } from '@poietica/workbench/nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 技能页夹具：三条不同来源的技能（内置 / 本机 / 项目），本机那条可停用与移除。
 * 右坞用真实 WindowShell（无标签条的设置页裸面板），键位走真实 keymap。
 */

const SKILLS = [
  {
    id: 'builtin-review',
    name: '代码审查',
    description: '按清单逐条过一遍改动',
    source: 'builtin',
    enabled: true,
    path: 'C:/builtin/review/SKILL.md',
  },
  {
    id: 'user-notes',
    name: '我的笔记',
    description: '',
    source: 'user',
    enabled: true,
    path: String.raw`C:\skills\notes`,
  },
  {
    id: 'project-deploy',
    name: '部署流程',
    description: '本仓库的发布步骤',
    source: 'project',
    enabled: false,
    path: String.raw`D:\repo\.skills\deploy\SKILL.md`,
  },
] as const

const MARKDOWN: Readonly<Record<string, string>> = {
  'builtin-review': '# 代码审查\n\n没有 frontmatter 的旧技能。',
  'user-notes':
    '---\nname: 我的笔记\ndescription: 记录零碎想法\ntype: prompt\nwhenToUse: 随时记一笔\n---\n\n# 我的笔记\n\n- 第一条\n- 第二条',
  'project-deploy':
    '---\nname: 部署流程\ndescription: 本仓库的发布步骤\ndisableModelInvocation: true\n---\n\n# 发布步骤\n\n1. 打标签\n2. 推送',
}

class FixtureCore {
  readonly rows = signal<readonly SkillInfoView[]>(SKILLS.map((skill) => ({ ...skill })))
  readonly removed = signal('')
  readonly enabledChange = signal('')
  readonly installed = signal('')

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
      const input = params as { skillId: string }
      return { markdown: MARKDOWN[input.skillId] ?? '# 未命名\n' } as T
    }
    if (method === 'skills.install') {
      const input = params as { source: { kind: string; path: string } }
      this.installed.set(`${input.source.kind}=${input.source.path}`)
      return SKILLS[1] as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

const core = new FixtureCore()
const session = new SkillsSession(core)

function SkillsApp() {
  const documentVisible = signal(false)
  const cancelPick = signal(false)
  effect(() => () => session.dispose())
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1400, height: 900 }} restoreBounds={false}>
      <View style={{ flex: 1, flexDirection: 'column' }}>
        <View style={{ height: 32, flexDirection: 'row', gap: 8, paddingHorizontal: 8, alignItems: 'center' }}>
          <Text testID="fixture-removed" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.removed()}
          </Text>
          <Text testID="fixture-enabled" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.enabledChange()}
          </Text>
          <Text testID="fixture-installed" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.installed()}
          </Text>
          <View
            testID="skills-cancel-next"
            role="button"
            onPress={() => cancelPick.update((held) => !held)}
            style={{ height: 22, width: 100, backgroundColor: '#e8e8e8ff' }}
          >
            <Text style={{ fontSize: 11 }}>切换选择器取消</Text>
          </View>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <WindowShell
            sidebar={
              <View style={{ flex: 1, backgroundColor: '#f4f4f4' }}>
                <Text style={{ padding: 12, fontSize: 12 }}>设置导航</Text>
              </View>
            }
            main={
              <SkillsPage
                session={session}
                pickDirectory={async () => (cancelPick() ? null : 'C:/incoming/skill-folder')}
                pickZip={async () => (cancelPick() ? null : 'C:/incoming/skill-pack.zip')}
                documentVisible={() => documentVisible()}
                onDocumentVisibleChange={(open) => documentVisible.set(open)}
              />
            }
            dock={
              session.document() === null ? undefined : (
                <SkillDocumentPane document={() => session.document() ?? undefined} />
              )
            }
            dockOpen={documentVisible()}
            dockFullscreen={false}
            onCloseDock={() => documentVisible.set(false)}
          />
        </View>
      </View>
    </Window>
  )
}

mount(SkillsApp)
