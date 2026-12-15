import { color } from '@poietica/design-system/nsh'
import { Composer, type SessionConfigControl, type SessionUsageView } from '@poietica/feature-composer/ui-nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 输入卡夹具：走真实 Composer，但不接 Core —— 控件表、用量与分支都是固定夹具，
 * 用来驱动四个弹层（批准方式 / 模型档位 / 用量面板 / 项目与分支）并出截图。
 * 控件的当前值由本地信号持有，点一下改一个值，供测试断言「点了真的换了」。
 */

const CONTROLS: readonly SessionConfigControl[] = [
  {
    id: 'model',
    label: '模型',
    purpose: 'model',
    current: 'deepseek/deepseek-v4-flash',
    choices: [
      { value: 'deepseek/deepseek-v4-flash', label: 'DeepSeek-V4.1-Flash' },
      { value: 'deepseek/deepseek-v4', label: 'DeepSeek-V4.1' },
      { value: 'minimax/minimax-m4', label: 'MiniMax-M4' },
      { value: 'zhipu/glm-5.4', label: 'GLM-5.4' },
    ],
  },
  {
    id: 'thought',
    label: '思考',
    purpose: 'thought',
    current: 'max',
    choices: [
      { value: 'fast', label: '快速' },
      { value: 'balanced', label: '均衡' },
      { value: 'max', label: 'Max' },
    ],
  },
  {
    id: 'permission',
    label: '姿态',
    purpose: 'permission',
    current: 'auto',
    choices: [
      { value: 'manual', label: '请求批准' },
      { value: 'yolo', label: '帮我批准' },
      { value: 'auto', label: '完全访问权限' },
    ],
  },
  {
    id: 'plan',
    label: '计划',
    purpose: 'mode',
    current: 'off',
    choices: [
      { value: 'off', label: '直接执行', detail: '不先出计划，直接动手' },
      { value: 'on', label: '计划', detail: '先只读探查并给出计划，批准后再动手' },
    ],
  },
  {
    id: 'goal',
    label: '目标',
    purpose: 'mode',
    appliesOnSubmit: true,
    current: 'off',
    choices: [
      { value: 'off', label: '不收目标', detail: '按普通一轮对话处理' },
      { value: 'on', label: '目标', detail: '把它当作一个持续目标，达成前不中断' },
    ],
  },
]

const USAGE: SessionUsageView = {
  used: 13_900,
  size: 1_000_000,
  breakdown: { systemPrompt: 1_900, systemTools: 8_500, systemContext: 446, skills: 385, messages: 2_700 },
  tokens: { input: 20_000, output: 40_000, cacheRead: 6_000, cacheWrite: 900, total: 66_900 },
}

function ComposerApp() {
  const controls = signal<readonly SessionConfigControl[]>(CONTROLS)
  const last = signal('')

  const select = (controlId: string, value: string) => {
    last.set(`${controlId}=${value}`)
    controls.update((held) =>
      held.map((control) => (control.id === controlId ? { ...control, current: value } : control)),
    )
  }

  return (
    <Window id="main" title="Composer" frame="none" defaultSize={{ width: 820, height: 460 }} restoreBounds={false}>
      {/*
       * 与真实入口页同一纵向结构：上半 ballast、输入卡居中、下半 ballast。
       * 贴底会把向下开的分支菜单裁掉（真实入口页下方还有一段 ballast）。
       */}
      <View
        style={{
          flex: 1,
          backgroundColor: color('cp-ground'),
          paddingHorizontal: 24,
          gap: 12,
        }}
      >
        <View style={{ flex: 1 }} />
        <Text testID="last-action" style={{ fontSize: 12 }}>
          {last()}
        </Text>
        <Composer
          workspaceName="Veylo"
          workspaces={[
            { id: 'w1', name: 'Veylo' },
            { id: 'w2', name: 'poietica' },
            { id: 'w3', name: 'MyGo' },
          ]}
          activeWorkspaceId="w1"
          branch={() => 'main'}
          branches={() => ['main', 'feature/nsh-native', 'fix/composer']}
          skills={() => [
            { name: 'code-review', description: '审查改动并给出结论' },
            { name: 'release-notes', description: '按提交生成发布说明' },
          ]}
          mcpServers={() => [
            { name: 'poietica-automations', detail: '已连接 · 6 个工具' },
            { name: 'github', detail: '未连接' },
          ]}
          controls={() => controls()}
          controlsPending={() => false}
          usage={() => USAGE}
          onSelectControl={select}
          onSelectWorkspace={(workspaceId) => last.set(`workspace=${workspaceId}`)}
          onAddWorkspace={() => last.set('add-workspace')}
          onSelectBranch={(branch) => last.set(`branch=${branch}`)}
          onCreateBranch={(branch) => last.set(`create-branch=${branch}`)}
          onSubmit={(text, skills) => last.set(`send=${text}|skills=${(skills ?? []).join(',')}`)}
        />
        <View style={{ flex: 1 }} />
      </View>
    </Window>
  )
}

mount(() => ComposerApp())
