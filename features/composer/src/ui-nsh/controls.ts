/*
 * 输入卡读的控件表与上下文用量：形状、换算与几何全在这一份，模型选择器 / 批准方式 / 用量圆环
 * 与 conversation 的界面会话共用。
 *
 * 形状是 Core `controls.*` 应答里真的会读的那几格 —— 不 import `@poietica/conversation-kit` 或
 * `@poietica/runtime-protocol`：nsh 应用里任何一条通往 `@oh-my-pi/pi-ai`（经 omp-types）的依赖
 * 都会把 `@types/node` 拖进类型图，nsh 自带的 `process` / `setTimeout` 环境声明被它顶掉，
 * core-client 与 window-shell 一起报类型错（实测）。nsh 侧一向这样自留一份轻形状（见
 * extensions 的 SkillInfoView / McpServerView、conversation 的 timeline/group.ts）。
 *
 * 换算口径与 DOM 版同一条（conversation 的 control-shapes.ts，本体在 conversation-kit）；
 * 改词表时两处要一起改。
 */

export type SessionConfigPurpose = 'model' | 'thought' | 'permission' | 'mode' | 'other'

export interface SessionConfigChoice {
  readonly value: string
  readonly label: string
  readonly detail?: string
}

export interface SessionConfigControl {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly purpose: SessionConfigPurpose
  readonly appliesOnSubmit?: true
  readonly current: string
  readonly choices: readonly SessionConfigChoice[]
}

export interface ContextBreakdownView {
  readonly systemPrompt: number
  readonly systemContext: number
  readonly systemTools: number
  readonly skills: number
  readonly messages: number
}

export interface SessionTokensView {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly total: number
}

/** 上下文用量：圆环与面板的读数（引擎报 null 的那一块就不画）。 */
export interface SessionUsageView {
  readonly used: number
  readonly size: number
  readonly breakdown: ContextBreakdownView | null
  readonly tokens: SessionTokensView | null
}

export type SessionGoalStatus = 'active' | 'paused' | 'blocked' | 'complete'

/** 目标快照：`receivedAt` 是这份快照到手的本地时刻，用来走「已运行」的秒针。 */
export interface SessionGoalSnapshotView {
  readonly objective: string
  readonly completionCriterion: string | null
  readonly status: SessionGoalStatus
  readonly turnsUsed: number
  readonly tokensUsed: number
  readonly wallClockMs: number
}

export interface SessionGoalView extends SessionGoalSnapshotView {
  readonly receivedAt: number
}

/** Core `controls.*` 应答里真的会读的那几格（契约 `Controls` 的子集）。 */
export interface ControlsPayload {
  readonly model: {
    readonly current: { readonly provider: string; readonly id: string } | null
    readonly choices: readonly {
      readonly ref: { readonly provider: string; readonly id: string }
      readonly label: string
    }[]
  }
  readonly thinking: {
    readonly current: string | null
    readonly choices: readonly { readonly id: string; readonly label: string }[]
  }
  readonly posture: 'ask' | 'auto-edit' | 'full-access'
  readonly planMode: boolean
  readonly goal: string | null
  readonly goalSnapshot?: SessionGoalSnapshotView | null
  readonly available: { readonly plan: boolean; readonly goal: boolean }
  readonly context: {
    readonly usedTokens: number
    readonly windowTokens: number
    readonly breakdown: ContextBreakdownView | null
    readonly session: SessionTokensView | null
  } | null
}

/** 计划那一档的两个取值（与产品侧 appliesOnSubmit 的选择器同词表）。 */
export const PLAN_CONTROL_ID = 'plan'
export const PLAN_ENABLED = 'on'
export const PLAN_DISABLED = 'off'
export const GOAL_CONTROL_ID = 'goal'
export const GOAL_ENABLED = 'on'
export const GOAL_DISABLED = 'off'

/* ── 引擎控件表 → 工具条那五格：口径与 DOM 版同一条（conversation 的 control-shapes）。 ───────── */

/**
 * 产品侧那一档（manual / yolo / auto）↔ 引擎的 Posture（ask / auto-edit / full-access）。
 * 按 omp 的 approvalMode 对齐：ask → always-ask → manual；auto-edit → write → yolo；full-access → yolo → auto。
 */
export const POSTURE_TO_CONTROL: Readonly<Record<ControlsPayload['posture'], string>> = Object.freeze({
  ask: 'manual',
  'auto-edit': 'yolo',
  'full-access': 'auto',
})

/** 产品侧的那一档 → 引擎的 Posture。认不出就是 undefined（不猜）。 */
export function postureOfControl(value: string): ControlsPayload['posture'] | undefined {
  return (Object.keys(POSTURE_TO_CONTROL) as ControlsPayload['posture'][]).find((p) => POSTURE_TO_CONTROL[p] === value)
}

function modelThinkingControlsOf(controls: ControlsPayload): readonly SessionConfigControl[] {
  const modelCurrent =
    controls.model.current === null ? '' : `${controls.model.current.provider}/${controls.model.current.id}`
  return [
    {
      id: 'model',
      label: '模型',
      purpose: 'model',
      current: modelCurrent,
      choices: controls.model.choices.map((choice) => ({
        value: `${choice.ref.provider}/${choice.ref.id}`,
        label: choice.label,
      })),
    },
    {
      id: 'thought',
      label: '思考',
      purpose: 'thought',
      current: controls.thinking.current ?? '',
      choices: controls.thinking.choices.map((level) => ({ value: level.id, label: level.label })),
    },
  ]
}

export function sessionConfigControlsOf(controls: ControlsPayload | null | undefined): readonly SessionConfigControl[] {
  if (controls?.model === undefined || controls?.thinking === undefined) return []
  const modelThinking = modelThinkingControlsOf(controls)
  const permission: SessionConfigControl = {
    id: 'permission',
    label: '姿态',
    purpose: 'permission',
    current: POSTURE_TO_CONTROL[controls.posture] ?? 'manual',
    choices: [
      { value: 'manual', label: '请求批准' },
      { value: 'yolo', label: '帮我批准' },
      { value: 'auto', label: '完全访问权限' },
    ],
  }
  /* 计划与目标在 agent 设置里被关掉时**整颗不画** —— 画一个点了会报错的按钮比不画更糟。 */
  const controlsOut: SessionConfigControl[] = [...modelThinking, permission]
  if (controls.available?.plan === true) {
    controlsOut.push({
      id: PLAN_CONTROL_ID,
      label: '计划',
      purpose: 'mode',
      current: controls.planMode ? PLAN_ENABLED : PLAN_DISABLED,
      choices: [
        { value: PLAN_DISABLED, label: '直接执行', detail: '不先出计划，直接动手' },
        { value: PLAN_ENABLED, label: '计划', detail: '先只读探查并给出计划，批准后再动手' },
      ],
    })
  }
  if (controls.available?.goal === true) {
    controlsOut.push({
      id: GOAL_CONTROL_ID,
      label: '目标',
      purpose: 'mode',
      appliesOnSubmit: true,
      current: controls.goal === null ? GOAL_DISABLED : GOAL_ENABLED,
      choices: [
        { value: GOAL_DISABLED, label: '不收目标', detail: '按普通一轮对话处理' },
        { value: GOAL_ENABLED, label: '目标', detail: '把它当作一个持续目标，达成前不中断' },
      ],
    })
  }
  return controlsOut
}

/** 上下文用量：引擎报 null 的那一块就不画。 */
export function sessionUsageOf(context: ControlsPayload['context']): SessionUsageView | undefined {
  if (context === null || context === undefined) return undefined
  return {
    used: context.usedTokens,
    size: context.windowTokens,
    breakdown: context.breakdown,
    tokens: context.session,
  }
}

/** 目标快照：没有（null / 旧载荷缺这一格）返回 undefined，整枚胶囊不画。 */
export function sessionGoalOf(
  snapshot: ControlsPayload['goalSnapshot'],
  receivedAt: number,
): SessionGoalView | undefined {
  if (snapshot === null || snapshot === undefined) return undefined
  return {
    objective: snapshot.objective,
    completionCriterion: snapshot.completionCriterion,
    status: snapshot.status,
    turnsUsed: snapshot.turnsUsed,
    tokensUsed: snapshot.tokensUsed,
    wallClockMs: snapshot.wallClockMs,
    receivedAt,
  }
}

/* ── 控件表的读数：模型胶囊、档位胶囊与加号面板共用这几条。 ─────────────────────────────── */

/** 只有 on/off 两档、且语义是「开关」的那几格（模式 / 目标），不是下拉。 */
export function isToggleControl(control: SessionConfigControl): boolean {
  const values = new Set(control.choices.map((choice) => choice.value))
  return values.size === 2 && values.has('off') && values.has('on')
}

/** 候选集里没有生效值时退回原文：空白胶囊说不出此刻在用什么。 */
export function chosen(control: SessionConfigControl): string {
  const inForce = control.choices.find((choice) => choice.value === control.current)
  return inForce === undefined ? control.current : labelOf(control, inForce)
}

/** 档位名去掉重复的控件名前缀（「思考：高」→「高」）；档位首字母大写。 */
export function labelOf(control: SessionConfigControl, choice: SessionConfigChoice): string {
  const prefix = `${control.label}`
  const stripped = choice.label.startsWith(prefix) ? choice.label.slice(prefix.length).trimStart() : ''
  const label = stripped.length > 0 ? stripped : choice.label
  return control.purpose === 'thought' ? label.charAt(0).toUpperCase() + label.slice(1) : label
}

const ORDER: readonly string[] = ['model', 'thought', 'other']

function rank(purpose: SessionConfigPurpose): number {
  const found = ORDER.indexOf(purpose)
  return found < 0 ? ORDER.length : found
}

/** 模型选择器读的那两格：模型与思考，按「模型在前、档位在后」排。 */
export function sessionControlRows(controls: readonly SessionConfigControl[]): readonly SessionConfigControl[] {
  return [...controls]
    .filter((control) => ORDER.includes(control.purpose))
    .sort((left, right) => rank(left.purpose) - rank(right.purpose))
}

/* ── 上下文用量：圆环、分段条与两行会话用量的算法（照 DOM 版 context-gauge.tsx）。 ─────────── */

/** token 数的短写（39.9K、151K、1.5M）。 */
export function formatTokens(value: number): string {
  const scaled = (candidate: number) =>
    candidate >= 100 ? String(Math.round(candidate)) : String(Math.round(candidate * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

const PERCENT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, style: 'percent' })

/**
 * 缓存命中率 = cacheRead ÷（input + cacheRead + cacheWrite）。分母是「这次请求的提示词」口径；
 * 还没有任何输入（新会话）时没有比率可言，交 null，屏幕画「—」而不是 0%。
 */
export function cacheHitRate(tokens: SessionTokensView): number | null {
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite
  return prompt > 0 ? tokens.cacheRead / prompt : null
}

/* 75/90/95 起依次提醒、该收、下一句可能塞不下。 */
export function levelOf(fraction: number): 'ok' | 'warn' | 'high' | 'critical' {
  if (fraction >= 0.95) return 'critical'
  if (fraction >= 0.9) return 'high'
  if (fraction >= 0.75) return 'warn'
  return 'ok'
}

/* 行序即条上分段顺序，与 omp 自己的 /context 面板同序。 */
export const GAUGE_ROWS = [
  { key: 'systemPrompt', label: '系统提示词', tint: 'system' },
  { key: 'systemTools', label: '工具定义', tint: 'tools' },
  { key: 'systemContext', label: '系统上下文', tint: 'context' },
  { key: 'skills', label: '技能', tint: 'skills' },
  { key: 'messages', label: '对话消息', tint: 'messages' },
] as const

export interface GaugeLayout {
  readonly fraction: number
  readonly label: string
  readonly reading: string
  readonly used: number
  readonly size: number
  readonly segments: readonly { readonly key: string; readonly tint?: string; readonly width: number }[]
  readonly breakdown: ContextBreakdownView | null
  readonly session: { readonly cacheHitRate: string; readonly tokensSpent: string } | null
}

/** 段宽 = 读数 × 该类占「已用那几类之和」的比例，各段合计正好等于读数。 */
export function gaugeLayout(usage: SessionUsageView): GaugeLayout {
  const fraction = Math.min(Math.max(usage.used / usage.size, 0), 1)
  const percent = Math.round(fraction * 100)
  const breakdown = usage.breakdown
  const total =
    breakdown === null
      ? 0
      : breakdown.systemPrompt + breakdown.systemTools + breakdown.systemContext + breakdown.skills + breakdown.messages
  const tokens = usage.tokens
  const rate = tokens === null ? null : cacheHitRate(tokens)

  return {
    breakdown,
    fraction,
    session:
      tokens === null
        ? null
        : {
            cacheHitRate: rate === null ? '—' : PERCENT.format(rate),
            tokensSpent: `~${formatTokens(tokens.total)}`,
          },
    label: PERCENT.format(fraction),
    reading: `${percent}%`,
    used: usage.used,
    size: usage.size,
    segments:
      breakdown === null || total === 0
        ? [{ key: 'total', width: percent }]
        : GAUGE_ROWS.map((row) => ({
            key: row.key,
            tint: row.tint,
            width: (percent * breakdown[row.key]) / total,
          })).filter((segment) => segment.width > 0),
  }
}
