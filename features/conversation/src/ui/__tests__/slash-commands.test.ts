import { describe, expect, test } from 'bun:test'
import {
  availableCommands,
  type CommandContext,
  type CommandControl,
  decideSlash,
  pickChoice,
  planValueOf,
  resolveCommand,
  type SlashCommandWire,
} from '../slash-commands'

const ENGINE: readonly SlashCommandWire[] = [
  { name: 'compact', aliases: [], description: null, hint: null, source: 'builtin' },
  { name: 'plan', aliases: [], description: null, hint: null, source: 'builtin' },
  { name: 'retry', aliases: [], description: null, hint: null, source: 'builtin' },
  { name: 'init', aliases: [], description: null, hint: null, source: 'builtin' },
  { name: 'new', aliases: [], description: '改名为 engine 里的内部命令', hint: null, source: 'builtin' },
  { name: 'review', aliases: [], description: null, hint: '[要求]', source: 'file' },
  { name: 'deploy', aliases: ['ship'], description: '发布脚本', hint: '<环境>', source: 'custom' },
  { name: 'prompt-a', aliases: [], description: '提示词 A', hint: '', source: 'mcp_prompt' },
]

const CONTROLS: readonly CommandControl[] = [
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
]

function context(overrides: Partial<CommandContext> = {}): CommandContext {
  return {
    place: 'idle',
    engine: ENGINE,
    controls: CONTROLS,
    status: 'idle',
    can: { rename: true, export: true, share: true, context: true },
    ...overrides,
  }
}

function names(items: readonly { readonly name: string }[]): string[] {
  return items.map((item) => item.name)
}

describe('可用命令清单', () => {
  test('入口草稿不列会话内命令，只留通用命令与交给模型的工作流命令', () => {
    const commands = availableCommands(
      context({ place: 'draft', can: { rename: false, export: false, share: false, context: false } }),
    )
    const list = names(commands)
    expect(list).toContain('plan')
    expect(list).toContain('model')
    expect(list).toContain('effort')
    expect(list).toContain('review')
    expect(list).toContain('init')
    expect(list).toContain('settings')
    expect(list).toContain('mcp')
    expect(list).toContain('deploy')
    expect(list).toContain('prompt-a')
    expect(list).not.toContain('new')
    expect(list).not.toContain('rename')
    expect(list).not.toContain('compact')
    expect(list).not.toContain('retry')
  })

  test('对话空闲列出引擎命令与用户命令，忙碌时压低引擎命令与用户命令', () => {
    const idle = names(availableCommands(context()))
    expect(idle).toContain('new')
    expect(idle).toContain('fork')
    expect(idle).toContain('rename')
    expect(idle).toContain('compact')
    expect(idle).toContain('review')
    expect(idle).toContain('deploy')
    expect(idle).toContain('prompt-a')
    expect(idle).not.toContain('retry')

    const busy = names(availableCommands(context({ place: 'busy' })))
    expect(busy).toContain('new')
    expect(busy).toContain('fork')
    expect(busy).toContain('plan')
    expect(busy).not.toContain('compact')
    expect(busy).not.toContain('deploy')
  })

  test('引擎没有的内置命令不列，权限门控命令按 can 判定', () => {
    const noEngine = names(availableCommands(context({ engine: [] })))
    expect(noEngine).not.toContain('compact')
    expect(noEngine).not.toContain('review')
    expect(noEngine).toContain('new')

    const noRights = availableCommands(context({ can: { rename: false, export: false, share: false, context: false } }))
    expect(names(noRights)).not.toContain('rename')
    expect(names(noRights)).not.toContain('export')
    expect(names(noRights)).not.toContain('share')
    expect(names(noRights)).not.toContain('context')
  })

  test('引擎内置同名命令不重复列成用户命令', () => {
    const commands = availableCommands(context())
    expect(commands.filter((command) => command.name === 'review')).toHaveLength(1)
    expect(commands.find((command) => command.name === 'deploy')?.input).toEqual({
      kind: 'text',
      required: true,
      placeholder: '环境',
    })
    expect(commands.find((command) => command.name === 'review')?.input).toEqual({
      kind: 'text',
      required: false,
      placeholder: '审查要求，可留空',
    })
    expect(commands.find((command) => command.name === 'prompt-a')?.group).toBe('mcp')
  })

  test('选项型命令的动态选项与当前值来自控件表', () => {
    const commands = availableCommands(context())
    const plan = commands.find((command) => command.name === 'plan')
    expect(plan?.input).toMatchObject({ kind: 'choice', current: 'off' })
    const model = commands.find((command) => command.name === 'model')
    expect(model?.input).toMatchObject({ kind: 'choice', current: 'deepseek/deepseek-v4' })
    const effort = commands.find((command) => command.name === 'effort')
    expect(effort?.input).toMatchObject({ kind: 'choice', current: 'max' })
  })

  test('缺少计划控件时不列计划命令，缺少推理控件时不列 effort', () => {
    const commands = names(availableCommands(context({ controls: [] })))
    expect(commands).not.toContain('plan')
    expect(commands).not.toContain('effort')
    expect(commands).toContain('model')
  })

  test('retry 只在上一轮失败或被打断且引擎提供时出现', () => {
    expect(names(availableCommands(context({ status: 'idle' })))).not.toContain('retry')
    expect(names(availableCommands(context({ status: 'error' })))).toContain('retry')
    expect(names(availableCommands(context({ status: 'interrupted' })))).toContain('retry')
    expect(names(availableCommands(context({ status: 'error', engine: [] })))).not.toContain('retry')
  })
})

describe('命令解析与分发目标', () => {
  test('可用命令解析为 ready 并带效果', () => {
    const ready = resolveCommand('plan', context())
    expect(ready?.kind).toBe('ready')
    if (ready?.kind === 'ready') expect(ready.command.effect).toEqual({ kind: 'native', action: 'plan' })

    const settings = resolveCommand('config', context())
    expect(settings?.kind).toBe('ready')
    if (settings?.kind === 'ready') expect(settings.command.effect).toEqual({ kind: 'native', action: 'settings' })

    const mcp = resolveCommand('mcp', context())
    expect(mcp?.kind).toBe('ready')
    if (mcp?.kind === 'ready') expect(mcp.command.effect).toEqual({ kind: 'openSettings', page: 'extensions.mcp' })
  })

  test('此刻办不了的内置命令给出原因，不认识的交回 null，隐藏的内置返回 hidden', () => {
    const busy = resolveCommand('compact', context({ place: 'busy' }))
    expect(busy).toEqual({ kind: 'blocked', reason: '/compact agent 正在回复：等这一轮结束（或先停止）再用' })

    const noEngine = resolveCommand('compact', context({ engine: [] }))
    expect(noEngine).toEqual({ kind: 'blocked', reason: '/compact 现在不可用' })

    const retry = resolveCommand('retry', context({ status: 'idle' }))
    expect(retry).toEqual({ kind: 'blocked', reason: '上一轮没有失败，不需要重试' })

    expect(resolveCommand('nope', context())).toBeNull()
    const builtinEngine: readonly SlashCommandWire[] = [
      { name: 'changelog', aliases: [], description: null, hint: null, source: 'builtin' },
    ]
    const hidden = resolveCommand('changelog', context({ engine: builtinEngine }))
    expect(hidden).toEqual({ kind: 'hidden', name: 'changelog' })
  })

  test('引擎里的未知内置命令不放到界面上', () => {
    const engine: readonly SlashCommandWire[] = [
      { name: 'changelog', aliases: [], description: null, hint: null, source: 'builtin' },
    ]
    expect(availableCommands(context({ engine })).some((command) => command.name === 'changelog')).toBe(false)
    expect(resolveCommand('changelog', context({ engine }))).toEqual({ kind: 'hidden', name: 'changelog' })
  })
})

describe('提交时的斜杠路由判定', () => {
  const base = { hasAttachments: false, hasSkills: false, context: context() }

  test('普通文本、未知命令、带附件或技能都放行给普通发送', () => {
    expect(decideSlash({ ...base, text: '帮我看看代码' })).toEqual({ kind: 'none' })
    expect(decideSlash({ ...base, text: '/usr/bin/env' })).toEqual({ kind: 'none' })
    expect(decideSlash({ ...base, text: '/plan on', hasAttachments: true })).toEqual({ kind: 'none' })
    expect(decideSlash({ ...base, text: '/plan on', hasSkills: true })).toEqual({ kind: 'none' })
  })

  test('可用命令交给分发并带上参数', () => {
    const decision = decideSlash({ ...base, text: '/model  deepseek/deepseek-v4  ' })
    expect(decision.kind).toBe('run')
    if (decision.kind === 'run') {
      expect(decision.command.name).toBe('model')
      expect(decision.command.effect).toEqual({ kind: 'native', action: 'model' })
      expect(decision.args).toBe('deepseek/deepseek-v4')
    }
  })

  test('此刻办不了的内置命令与隐藏命令给出驳回横幅', () => {
    expect(decideSlash({ ...base, text: '/compact', context: context({ place: 'busy' }) })).toEqual({
      kind: 'reject',
      message: '/compact agent 正在回复：等这一轮结束（或先停止）再用',
    })
    const engine: readonly SlashCommandWire[] = [
      { name: 'changelog', aliases: [], description: null, hint: null, source: 'builtin' },
    ]
    expect(decideSlash({ ...base, text: '/changelog', context: context({ engine }) })).toEqual({
      kind: 'reject',
      message: 'Poietica 里没有 /changelog 这条命令',
    })
  })
})

describe('参数匹配辅助', () => {
  test('pickChoice 认原词与唯一包含命中', () => {
    const model = CONTROLS[1]
    expect(pickChoice(model, 'minimax/minimax-m4')).toBe('minimax/minimax-m4')
    expect(pickChoice(model, '不存在')).toBeNull()
    expect(pickChoice(model, 'MiniMax')).toBe('minimax/minimax-m4')
    expect(pickChoice(model, 'm4')).toBe('minimax/minimax-m4')
    expect(pickChoice(model, 'deepseek')).toBe('deepseek/deepseek-v4')
    expect(pickChoice(model, 'xyz')).toBeNull()
    expect(pickChoice(undefined, 'x')).toBeNull()
  })

  test('planValueOf 默认切换，接受中英文开关词', () => {
    expect(planValueOf('', CONTROLS[0])).toBe('on')
    expect(planValueOf('', { ...CONTROLS[0], current: 'on' } as CommandControl)).toBe('off')
    expect(planValueOf('开启', CONTROLS[0])).toBe('on')
    expect(planValueOf('off', CONTROLS[0])).toBe('off')
    expect(planValueOf('maybe', CONTROLS[0])).toBeNull()
  })
})
