import { color } from '@poietica/design-system/nsh'
import {
  Composer,
  type ComposerCommand,
  type SessionConfigControl,
  type SessionUsageView,
} from '@poietica/feature-composer/ui-nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 斜杠命令面板夹具：斜杠面板三阶段（命令 / 选项 / 参数）、键盘选择与加号面板让位。 */

const COMMANDS: readonly ComposerCommand[] = [
  {
    name: 'compact',
    aliases: [],
    description: '把较早的对话压缩成摘要，腾出上下文',
    group: 'conversation',
    input: { kind: 'text', required: false, placeholder: '压缩时要保留的重点，可留空' },
  },
  {
    name: 'plan',
    aliases: [],
    description: '计划模式：先出方案，批准后再动手',
    group: 'mode',
    input: {
      kind: 'choice',
      choices: [
        { value: 'on', label: '开启' },
        { value: 'off', label: '关闭' },
      ],
      current: 'off',
    },
  },
  {
    name: 'force',
    aliases: [],
    description: '让下一轮必须使用指定工具',
    group: 'model',
    input: { kind: 'text', required: true, placeholder: '工具名，后面可接要求' },
  },
  {
    name: 'init',
    aliases: [],
    description: '为当前项目生成 AGENTS.md',
    group: 'workflow',
    input: { kind: 'none' },
  },
  {
    name: 'mcp',
    aliases: [],
    description: '打开 MCP 设置',
    group: 'settings',
    input: { kind: 'none' },
  },
]

const CONTROLS: readonly SessionConfigControl[] = [
  {
    id: 'model',
    label: '模型',
    purpose: 'model',
    current: 'deepseek/deepseek-v4',
    choices: [
      { value: 'deepseek/deepseek-v4', label: 'DeepSeek-V4' },
      { value: 'minimax/minimax-m4', label: 'MiniMax-M4' },
    ],
  },
  {
    id: 'thought',
    label: '思考',
    purpose: 'thought',
    current: 'max',
    choices: [
      { value: 'fast', label: '快速' },
      { value: 'max', label: 'Max' },
    ],
  },
  {
    id: 'plan',
    label: '计划',
    purpose: 'mode',
    current: 'off',
    choices: [
      { value: 'off', label: '直接执行' },
      { value: 'on', label: '开启' },
    ],
  },
]

const USAGE: SessionUsageView = {
  used: 13_900,
  size: 1_000_000,
  breakdown: { systemPrompt: 1_900, systemTools: 8_500, systemContext: 446, skills: 385, messages: 2_700 },
  tokens: { input: 20_000, output: 40_000, cacheRead: 6_000, cacheWrite: 900, total: 66_900 },
}

function ComposerSlashApp() {
  const last = signal('')
  const contextRequest = signal(0)
  const controlsRequest = signal<{ readonly seq: number; readonly pane: 'level' | 'model' } | null>(null)
  const openContext = () => contextRequest.update((value) => value + 1)
  const openControls = (pane: 'level' | 'model') =>
    controlsRequest.update((value) => ({ seq: (value?.seq ?? 0) + 1, pane }))

  return (
    <Window
      id="main"
      title="Composer slash"
      frame="none"
      defaultSize={{ width: 820, height: 460 }}
      restoreBounds={false}
    >
      <View style={{ flex: 1, backgroundColor: color('cp-ground'), paddingHorizontal: 24, gap: 12 }}>
        <View style={{ flexDirection: 'row', gap: 6, paddingTop: 8 }}>
          <Probe testID="probe-context" label="打开上下文" onPress={openContext} />
          <Probe testID="probe-model" label="打开模型" onPress={() => openControls('model')} />
          <Probe testID="probe-level" label="打开档位" onPress={() => openControls('level')} />
        </View>
        <View style={{ flex: 1 }} />
        <Text testID="last-action" style={{ fontSize: 12 }}>
          {last()}
        </Text>
        <Composer
          workspaceName="Veylo"
          controls={() => CONTROLS}
          controlsPending={() => false}
          usage={() => USAGE}
          slashCommands={() => COMMANDS}
          contextOpenRequest={() => contextRequest()}
          controlsOpenRequest={() => controlsRequest()}
          onSubmit={(text, skills) => last.set(`send=${text}|skills=${(skills ?? []).join(',')}`)}
        />
        <View style={{ flex: 1 }} />
      </View>
    </Window>
  )
}

function Probe(props: { readonly testID: string; readonly label: string; readonly onPress: () => void }) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{ height: 22, paddingHorizontal: 6, justifyContent: 'center', backgroundColor: '#e8e8e8' }}
    >
      <Text style={{ fontSize: 11 }}>{props.label}</Text>
    </View>
  )
}

mount(() => ComposerSlashApp())
