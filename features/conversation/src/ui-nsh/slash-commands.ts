/*
 * GUI 里的斜杠命令清单：哪些列、在哪儿列、选中之后做什么，都在这一处。
 *
 * 为什么不再「omp 有什么就列什么」：omp 的命令是为终端写的 —— 结果是一段英文、参数靠记、很多条在 GUI 里根本办不到
 * （`/ssh`、`/changelog`、`/dirs`……）。现在的规矩：
 *   1. 清单里没有的内置命令一律不列（手打也不执行，横幅说一句）；omp 新加一条命令，先写清楚 GUI 怎么办再放出来。
 *   2. 能落到现成界面的就落到界面：`/model` 开模型选择器、`/mcp` 开 MCP 设置页、`/export` 走导出对话框 ——
 *      敲命令等于点那个控件，不回一句「当前模型：…」。
 *   3. 只有 omp 才办得到的（压缩、交接、快速模式……）才交给 omp，并且只在它办得到的时候列：
 *      引擎只在空闲时收命令（engine.busy），入口页还没有会话 —— 这两种时候这些命令不出现。
 * 用户写的命令（文件命令、扩展命令、MCP 提示词）照 omp 的表全列：它们是交给模型的一段话，入口页按发送时才建对话。
 */

export type CommandGroupId =
  'conversation' | 'mode' | 'model' | 'workflow' | 'settings' | 'custom' | 'extension' | 'mcp'

export interface CommandChoice {
  readonly value: string
  readonly label: string
  readonly detail?: string | undefined
}

export type CommandInput =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'choice'
      readonly choices: readonly CommandChoice[]
      readonly current?: string | undefined
    }
  | { readonly kind: 'text'; readonly required: boolean; readonly placeholder: string }

export interface ComposerCommand {
  readonly name: string
  readonly aliases: readonly string[]
  readonly description: string
  readonly group: CommandGroupId
  readonly input: CommandInput
}

export interface CommandControl {
  readonly id: string
  readonly label: string
  readonly purpose: string
  readonly current: string
  readonly choices: readonly { readonly value: string; readonly label: string; readonly detail?: string | undefined }[]
}

const CONTROL_GROUP_ORDER: readonly CommandGroupId[] = [
  'conversation',
  'mode',
  'model',
  'workflow',
  'settings',
  'custom',
  'extension',
  'mcp',
]

const PLAN_CONTROL_ID = 'plan'
const PLAN_ENABLED = 'on'

function findCommand<T extends { readonly name: string; readonly aliases: readonly string[] }>(
  list: readonly T[],
  name: string,
): T | null {
  return list.find((command) => command.name === name || command.aliases.includes(name)) ?? null
}

function commandNameOf(text: string): string | null {
  const line = text.trimStart()
  if (!line.startsWith('/')) return null
  const body = line.slice(1)
  const end = body.search(/[\s:]/)
  const name = end === -1 ? body : body.slice(0, end)
  return name === '' ? null : name
}

function commandArgsOf(text: string): string {
  const line = text.trimStart()
  if (!line.startsWith('/')) return ''
  return line
    .slice(1)
    .replace(/^[^\s:]+:?/, '')
    .trim()
}

export type CommandPlace = 'draft' | 'idle' | 'busy'
export type CommandStatus = 'idle' | 'error' | 'interrupted'

export type CommandOutputTone = 'info' | 'success' | 'warning' | 'error'

export interface CommandOutputView {
  readonly seq: number
  readonly command: string
  readonly text: string
  readonly tone: CommandOutputTone
}

export type NativeAction =
  'new' | 'fork' | 'rename' | 'context' | 'export' | 'share' | 'plan' | 'model' | 'effort' | 'settings'

export interface SlashCommandWire {
  readonly name: string
  readonly aliases: readonly string[]
  readonly description: string | null
  readonly hint: string | null
  readonly source: 'builtin' | 'extension' | 'custom' | 'mcp_prompt' | 'file'
  readonly subcommands?: readonly { readonly name: string; readonly description: string | null }[]
}

export type CommandEffect =
  | { readonly kind: 'engine' }
  | { readonly kind: 'prompt' }
  | { readonly kind: 'native'; readonly action: NativeAction }
  | { readonly kind: 'openSettings'; readonly page: string }

export interface AvailableCommand extends ComposerCommand {
  readonly effect: CommandEffect
}

export interface CommandContext {
  readonly place: CommandPlace
  readonly engine: readonly SlashCommandWire[]
  readonly controls: readonly CommandControl[]
  readonly status: CommandStatus
  readonly can: {
    readonly rename: boolean
    readonly export: boolean
    readonly share: boolean
    readonly context: boolean
  }
}

interface BuiltinSpec {
  readonly name: string
  readonly aliases?: readonly string[]
  readonly group: CommandGroupId
  readonly description: string
  readonly places: readonly CommandPlace[]
  readonly engine?: true
  readonly effect: CommandEffect
  readonly input?: CommandInput | ((context: CommandContext) => CommandInput)
  readonly blocked?: (context: CommandContext) => string | null
}

const ON_OFF: readonly CommandChoice[] = [
  { value: 'on', label: '开启' },
  { value: 'off', label: '关闭' },
  { value: 'status', label: '查看当前状态' },
]

const ALWAYS: readonly CommandPlace[] = ['draft', 'idle', 'busy']
const IN_THREAD: readonly CommandPlace[] = ['idle', 'busy']
const IDLE: readonly CommandPlace[] = ['idle']
const DRAFT_OR_IDLE: readonly CommandPlace[] = ['draft', 'idle']

const optional = (placeholder: string): CommandInput => ({ kind: 'text', required: false, placeholder })
const choice = (choices: readonly CommandChoice[], current?: string): CommandInput => ({
  kind: 'choice',
  choices,
  ...(current === undefined ? {} : { current }),
})

const controlOf = (context: CommandContext, purpose: string): CommandControl | undefined =>
  context.controls.find((control) => control.purpose === purpose)

function controlInput(control: CommandControl | undefined): CommandInput {
  if (control === undefined || control.choices.length === 0) return { kind: 'none' }
  return choice(
    control.choices.map((entry) => ({ value: entry.value, label: entry.label })),
    control.current,
  )
}

const unless = (ok: (context: CommandContext) => boolean, reason: string) => (context: CommandContext) =>
  ok(context) ? null : reason

const BUILTINS: readonly BuiltinSpec[] = [
  {
    name: 'new',
    group: 'conversation',
    description: '新建对话',
    places: IN_THREAD,
    effect: { kind: 'native', action: 'new' },
  },
  {
    name: 'fork',
    aliases: ['branch'],
    group: 'conversation',
    description: '从这里分出一条新对话，保留全部上下文',
    places: IN_THREAD,
    effect: { kind: 'native', action: 'fork' },
  },
  {
    name: 'rename',
    group: 'conversation',
    description: '重命名对话；不写标题就按对话内容自动生成',
    places: IN_THREAD,
    effect: { kind: 'native', action: 'rename' },
    input: optional('新标题，留空自动生成'),
    blocked: unless((context) => context.can.rename, '这条对话还不能改名'),
  },
  {
    name: 'compact',
    group: 'conversation',
    description: '把较早的对话压缩成摘要，腾出上下文',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    input: optional('压缩时要保留的重点，可留空'),
  },
  {
    name: 'handoff',
    group: 'conversation',
    description: '把对话整理成交接摘要，并就地压缩上下文',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    input: optional('交接重点，可留空'),
  },
  {
    name: 'shake',
    group: 'conversation',
    description: '移除工具输出等大块内容，释放上下文',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    input: choice([
      { value: 'elide', label: '工具结果与大块内容', detail: '默认' },
      { value: 'images', label: '图片' },
      { value: 'thinking', label: '思考内容' },
    ]),
  },
  {
    name: 'retry',
    group: 'conversation',
    description: '重试上一轮失败的回复',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    blocked: unless(
      (context) => context.status === 'error' || context.status === 'interrupted',
      '上一轮没有失败，不需要重试',
    ),
  },
  {
    name: 'context',
    group: 'conversation',
    description: '查看上下文用量明细',
    places: IN_THREAD,
    effect: { kind: 'native', action: 'context' },
    blocked: unless((context) => context.can.context, '还没有上下文用量可看'),
  },
  {
    name: 'export',
    group: 'conversation',
    description: '把对话导出为 Markdown 文件',
    places: IN_THREAD,
    effect: { kind: 'native', action: 'export' },
    blocked: unless((context) => context.can.export, '这条对话还不能导出'),
  },
  {
    name: 'share',
    group: 'conversation',
    description: '生成加密的分享链接并复制',
    places: IN_THREAD,
    effect: { kind: 'native', action: 'share' },
    blocked: unless((context) => context.can.share, '这条对话还不能分享'),
  },
  {
    name: 'fresh',
    group: 'conversation',
    description: '重置与服务商的连接状态，对话记录不变',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
  },
  {
    name: 'plan',
    group: 'mode',
    description: '计划模式：先出方案，批准后再动手',
    places: ALWAYS,
    effect: { kind: 'native', action: 'plan' },
    input: (context) => {
      const plan = context.controls.find((control) => control.id === PLAN_CONTROL_ID)
      return choice(
        [
          { value: 'on', label: '开启' },
          { value: 'off', label: '关闭' },
        ],
        plan === undefined ? undefined : plan.current === PLAN_ENABLED ? 'on' : 'off',
      )
    },
    blocked: unless(
      (context) => context.controls.some((control) => control.id === PLAN_CONTROL_ID),
      '当前模型不支持计划模式',
    ),
  },
  {
    name: 'fast',
    group: 'mode',
    description: '快速模式：服务商的优先档，更快、更贵',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    input: choice([
      { value: 'on', label: '开启' },
      { value: 'ultra', label: '极速', detail: 'OpenAI 与支持它的 Codex 模型' },
      { value: 'off', label: '关闭' },
      { value: 'status', label: '查看当前状态' },
    ]),
  },
  {
    name: 'slow',
    group: 'mode',
    description: '慢速模式：flex 档或订阅低优先级，更便宜、更慢',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    input: choice(ON_OFF),
  },
  {
    name: 'extended-context',
    group: 'mode',
    description: '扩展上下文窗口',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    input: choice(ON_OFF),
  },
  {
    name: 'advisor',
    group: 'mode',
    description: '顾问：另一个模型审阅每一轮并给出建议',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    input: choice(ON_OFF),
  },
  {
    name: 'skillful',
    group: 'mode',
    description: '在这条对话的系统提示里列出可用技能',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    input: choice(ON_OFF),
  },
  {
    name: 'model',
    aliases: ['models', 'switch'],
    group: 'model',
    description: '切换模型',
    places: ALWAYS,
    effect: { kind: 'native', action: 'model' },
    input: (context) => controlInput(controlOf(context, 'model')),
  },
  {
    name: 'effort',
    group: 'model',
    description: '推理强度',
    places: ALWAYS,
    effect: { kind: 'native', action: 'effort' },
    input: (context) => controlInput(controlOf(context, 'thought')),
    blocked: unless((context) => controlOf(context, 'thought') !== undefined, '当前模型没有可调的推理强度'),
  },
  {
    name: 'force',
    group: 'model',
    description: '让下一轮必须使用指定工具',
    places: IDLE,
    engine: true,
    effect: { kind: 'engine' },
    input: { kind: 'text', required: true, placeholder: '工具名，后面可接要求' },
  },
  {
    name: 'review',
    group: 'workflow',
    description: '审查代码改动',
    places: DRAFT_OR_IDLE,
    engine: true,
    effect: { kind: 'prompt' },
    input: optional('审查要求，可留空'),
  },
  {
    name: 'init',
    group: 'workflow',
    description: '为当前项目生成 AGENTS.md',
    places: DRAFT_OR_IDLE,
    engine: true,
    effect: { kind: 'prompt' },
  },
  {
    name: 'green',
    group: 'workflow',
    description: '反复修复 CI 失败，直到分支通过',
    places: DRAFT_OR_IDLE,
    engine: true,
    effect: { kind: 'prompt' },
  },
  {
    name: 'annotate',
    group: 'workflow',
    description: '批注改动、文件或最近一条回复',
    places: DRAFT_OR_IDLE,
    engine: true,
    effect: { kind: 'prompt' },
    input: optional('批注对象，可留空'),
  },
  {
    name: 'ratchet',
    group: 'workflow',
    description: '为一段 LLM 流程建立评测，并自动迭代优化',
    places: DRAFT_OR_IDLE,
    engine: true,
    effect: { kind: 'prompt' },
    input: optional('流程与目标，可留空'),
  },
  {
    name: 'settings',
    aliases: ['config'],
    group: 'settings',
    description: '打开设置',
    places: ALWAYS,
    effect: { kind: 'native', action: 'settings' },
  },
  {
    name: 'mcp',
    group: 'settings',
    description: '打开 MCP 设置',
    places: ALWAYS,
    effect: { kind: 'openSettings', page: 'extensions.mcp' },
  },
  {
    name: 'skills',
    aliases: ['skill'],
    group: 'settings',
    description: '打开技能设置',
    places: ALWAYS,
    effect: { kind: 'openSettings', page: 'extensions.skills' },
  },
  {
    name: 'usage',
    group: 'settings',
    description: '打开用量概览',
    places: ALWAYS,
    effect: { kind: 'openSettings', page: 'usage.overview' },
  },
  {
    name: 'memory',
    group: 'settings',
    description: '打开记忆设置',
    places: ALWAYS,
    effect: { kind: 'openSettings', page: 'agent-settings.memory' },
  },
  {
    name: 'computer',
    group: 'settings',
    description: '打开电脑控制设置',
    places: ALWAYS,
    effect: { kind: 'openSettings', page: 'agent-settings.capabilities' },
  },
]

const SPEC_BY_NAME: ReadonlyMap<string, BuiltinSpec> = new Map(BUILTINS.map((spec) => [spec.name, spec]))

const SOURCE_GROUP: Readonly<Record<Exclude<SlashCommandWire['source'], 'builtin'>, CommandGroupId>> = {
  file: 'custom',
  custom: 'custom',
  extension: 'extension',
  mcp_prompt: 'mcp',
}

function userInput(command: SlashCommandWire): CommandInput {
  const hint = command.hint?.trim() ?? ''
  if (hint.startsWith('<')) return { kind: 'text', required: true, placeholder: hint.replace(/^<|>$/g, '') }
  return optional(hint === '' ? '参数，可留空' : `${hint.replace(/^\[|\]$/g, '')}，可留空`)
}

const PLACE_REASON: Readonly<Record<CommandPlace, string>> = {
  draft: '要在对话里用：先发出第一句话',
  idle: '在这里用不了',
  busy: 'agent 正在回复：等这一轮结束（或先停止）再用',
}

function blockedReason(spec: BuiltinSpec, context: CommandContext): string | null {
  if (spec.engine === true && findCommand(context.engine, spec.name) === null) return `/${spec.name} 现在不可用`
  if (!spec.places.includes(context.place)) return `/${spec.name} ${PLACE_REASON[context.place]}`
  return spec.blocked?.(context) ?? null
}

function builtinOf(spec: BuiltinSpec, context: CommandContext): AvailableCommand {
  const input = typeof spec.input === 'function' ? spec.input(context) : (spec.input ?? { kind: 'none' })
  return {
    name: spec.name,
    aliases: spec.aliases ?? [],
    description: spec.description,
    group: spec.group,
    input,
    effect: spec.effect,
  }
}

function takenNames(): ReadonlySet<string> {
  return new Set(BUILTINS.flatMap((spec) => [spec.name, ...(spec.aliases ?? [])]))
}

function userCommands(engine: readonly SlashCommandWire[], taken: ReadonlySet<string>): AvailableCommand[] {
  const out: AvailableCommand[] = []
  for (const command of engine) {
    if (command.source === 'builtin' || taken.has(command.name)) continue
    out.push({
      name: command.name,
      aliases: command.aliases,
      description: command.description ?? '',
      group: SOURCE_GROUP[command.source],
      input: userInput(command),
      effect: { kind: 'prompt' },
    })
  }
  return out
}

export function availableCommands(context: CommandContext): readonly AvailableCommand[] {
  const builtins = BUILTINS.filter((spec) => blockedReason(spec, context) === null).map((spec) =>
    builtinOf(spec, context),
  )
  const users = context.place === 'busy' ? [] : userCommands(context.engine, takenNames())
  const all = [...builtins, ...users]
  const order = (group: CommandGroupId): number => CONTROL_GROUP_ORDER.indexOf(group)
  return all
    .map((command, at) => ({ at, command }))
    .sort((a, b) => order(a.command.group) - order(b.command.group) || a.at - b.at)
    .map((entry) => entry.command)
}

export type CommandResolution =
  | { readonly kind: 'ready'; readonly command: AvailableCommand }
  | { readonly kind: 'blocked'; readonly reason: string }
  | { readonly kind: 'hidden'; readonly name: string }

export function resolveCommand(name: string, context: CommandContext): CommandResolution | null {
  const available = findCommand(availableCommands(context), name)
  if (available !== null) return { kind: 'ready', command: available }
  const spec = SPEC_BY_NAME.get(name) ?? BUILTINS.find((entry) => entry.aliases?.includes(name))
  if (spec !== undefined) {
    return { kind: 'blocked', reason: blockedReason(spec, context) ?? `/${spec.name} 现在不可用` }
  }
  const engine = findCommand(context.engine, name)
  if (engine === null) return null
  if (engine.source !== 'builtin') return { kind: 'blocked', reason: `/${engine.name} ${PLACE_REASON.busy}` }
  return { kind: 'hidden', name: engine.name }
}

export type SlashDecision =
  | { readonly kind: 'none' }
  | { readonly kind: 'reject'; readonly message: string }
  | { readonly kind: 'run'; readonly command: AvailableCommand; readonly args: string }

/** 一次提交是不是斜杠命令、该驳回还是执行：带附件或技能的当普通消息，不认识的名字同样放行。 */
export function decideSlash(input: {
  readonly text: string
  readonly hasAttachments: boolean
  readonly hasSkills: boolean
  readonly context: CommandContext
}): SlashDecision {
  if (input.hasAttachments || input.hasSkills) return { kind: 'none' }
  const name = commandNameOf(input.text)
  if (name === null) return { kind: 'none' }
  const resolved = resolveCommand(name, input.context)
  if (resolved === null) return { kind: 'none' }
  if (resolved.kind === 'blocked') return { kind: 'reject', message: resolved.reason }
  if (resolved.kind === 'hidden') {
    return { kind: 'reject', message: `Poietica 里没有 /${resolved.name} 这条命令` }
  }
  return { kind: 'run', command: resolved.command, args: commandArgsOf(input.text) }
}

/** 在一张选项表里认人敲的那个词：原词或名字相等优先，否则唯一的包含命中；认不出 / 不唯一交回 null。 */
export function pickChoice(control: CommandControl | undefined, wanted: string): string | null {
  if (control === undefined) return null
  const query = wanted.trim().toLowerCase()
  const exact = control.choices.find(
    (entry) => entry.value.toLowerCase() === query || entry.label.toLowerCase() === query,
  )
  if (exact !== undefined) return exact.value
  const hits = control.choices.filter(
    (entry) => entry.value.toLowerCase().includes(query) || entry.label.toLowerCase().includes(query),
  )
  return hits.length === 1 ? (hits[0]?.value ?? null) : null
}

export function planValueOf(args: string, control: CommandControl | undefined): string | null {
  const word = args.trim().toLowerCase()
  if (word === '') return control?.current === PLAN_ENABLED ? 'off' : 'on'
  if (['on', '开', '开启'].includes(word)) return 'on'
  if (['off', '关', '关闭'].includes(word)) return 'off'
  return null
}
