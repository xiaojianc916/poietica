import { describe, expect, test } from 'bun:test'
import {
  COMMAND_GROUPS,
  type ComposerCommand,
  commandArgsOf,
  commandNameOf,
  findCommand,
  rankChoices,
  rankCommands,
  slashStateOf,
} from '../slash-model'
import { slashPaletteGroups } from '../slash-palette'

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
    aliases: ['require'],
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

describe('斜杠模型', () => {
  test('名字与参数切分只认行首斜杠', () => {
    expect(commandNameOf('/model gpt-5')).toBe('model')
    expect(commandNameOf('  /rename: 新标题')).toBe('rename')
    expect(commandNameOf('/')).toBeNull()
    expect(commandNameOf('hello /model')).toBeNull()
    expect(commandArgsOf('/model gpt-5')).toBe('gpt-5')
    expect(commandArgsOf('/rename: 新标题')).toBe('新标题')
    expect(commandArgsOf('/plan')).toBe('')
    expect(commandArgsOf('not a command')).toBe('')
  })

  test('按名字或别名查找', () => {
    expect(findCommand(COMMANDS, 'plan')?.name).toBe('plan')
    expect(findCommand(COMMANDS, 'require')?.name).toBe('force')
    expect(findCommand(COMMANDS, 'missing')).toBeNull()
  })

  test('草稿斜杠状态区分名字与参数段', () => {
    expect(slashStateOf('/pl')).toEqual({ name: 'pl', rest: null })
    expect(slashStateOf('/plan ')).toEqual({ name: 'plan', rest: '' })
    expect(slashStateOf('/plan on')).toEqual({ name: 'plan', rest: 'on' })
    expect(slashStateOf('/plan\nnext')).toBeNull()
    expect(slashStateOf('plan')).toBeNull()
  })

  test('命令排序按匹配档与表内次序', () => {
    const ranked = rankCommands(COMMANDS, 'force')
    expect(ranked[0]?.name).toBe('force')
    expect(rankCommands(COMMANDS, 'require')[0]?.name).toBe('force')
    expect(rankCommands(COMMANDS, '设置').map((command) => command.name)).toEqual(['mcp'])
    const prefix = rankCommands(COMMANDS, 'p')
    expect(prefix.map((command) => command.name)).toEqual(['plan', 'compact', 'mcp'])
    expect(rankCommands(COMMANDS, '').length).toBe(COMMANDS.length)
  })

  test('选项过滤：精确、前缀、包含、无命中', () => {
    const choices = [
      { value: 'off', label: '关闭' },
      { value: 'on', label: '开启' },
      { value: 'ultra', label: '极速', detail: 'OpenAI 与支持它的 Codex 模型' },
    ]
    expect(rankChoices(choices, '开启')[0]?.value).toBe('on')
    expect(rankChoices(choices, 'o').map((choice) => choice.value)).toEqual(['off', 'on'])
    expect(rankChoices(choices, '极')[0]?.value).toBe('ultra')
    expect(rankChoices(choices, '没有')).toEqual([])
    expect(rankChoices(choices, '').length).toBe(3)
  })
})

describe('斜杠面板分组', () => {
  test('空查询按固定组序列出全部命令', () => {
    const groups = slashPaletteGroups(COMMANDS, '/')
    expect(groups.map((group) => group.heading)).toEqual(
      COMMAND_GROUPS.filter((group) => COMMANDS.some((command) => command.group === group.id)).map(
        (group) => group.heading,
      ),
    )
    expect(groups.flatMap((group) => group.rows).map((row) => row.label)).toEqual([
      '/compact',
      '/plan',
      '/force',
      '/init',
      '/mcp',
    ])
  })

  test('敲字后只留下匹配命令且没有图标', () => {
    const groups = slashPaletteGroups(COMMANDS, '/pl')
    expect(groups).toHaveLength(1)
    expect(groups[0]?.heading).toBe('模式')
    const row = groups[0]?.rows[0]
    expect(row?.label).toBe('/plan')
    expect(row?.icon).toBeUndefined()
    expect(row?.trail).toBe('关闭 ›')
    expect(row?.slash).toEqual({ fill: '/plan ', submit: false, tab: '/plan ' })
  })

  test('无参数命令回车直接执行，Tab 补空格', () => {
    const row = slashPaletteGroups(COMMANDS, '/init')[0]?.rows[0]
    expect(row?.slash).toEqual({ fill: '/init', submit: true, tab: '/init ' })
  })

  test('选项型命令第二阶段列出选项并勾上当前值', () => {
    const groups = slashPaletteGroups(COMMANDS, '/plan ')
    expect(groups[0]?.heading).toBe('/plan · 计划模式：先出方案，批准后再动手')
    expect(groups[0]?.rows.map((row) => row.label)).toEqual(['开启', '关闭'])
    expect(groups[0]?.rows[1]?.checked).toBe(true)
    expect(groups[0]?.rows[0]?.slash).toEqual({ fill: '/plan on', submit: true, tab: '/plan on' })
  })

  test('选项对不上时面板收起', () => {
    expect(slashPaletteGroups(COMMANDS, '/plan maybe')).toEqual([])
  })

  test('文字参数行展示占位与可执行提示，必填未写时禁用', () => {
    const optional = slashPaletteGroups(COMMANDS, '/compact ')[0]?.rows[0]
    expect(optional?.argument).toBe('压缩时要保留的重点，可留空')
    expect(optional?.hint).toBe('回车执行')
    expect(optional?.disabled).toBeUndefined()
    expect(optional?.slash).toEqual({ fill: '/compact', submit: true, tab: '/compact ' })

    const required = slashPaletteGroups(COMMANDS, '/force ')[0]?.rows[0]
    expect(required?.hint).toBe('先写参数')
    expect(required?.disabled).toBe(true)

    const filled = slashPaletteGroups(COMMANDS, '/force git')[0]?.rows[0]
    expect(filled?.argument).toBe('git')
    expect(filled?.hint).toBe('回车执行')
    expect(filled?.disabled).toBeUndefined()
    expect(filled?.slash?.fill).toBe('/force git')
  })

  test('无参数命令敲了空格后不再出面板', () => {
    expect(slashPaletteGroups(COMMANDS, '/init ')).toEqual([])
  })
})
