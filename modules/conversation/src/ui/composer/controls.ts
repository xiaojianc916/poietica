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

export interface SessionUsageView {
  readonly used: number
  readonly size: number
  readonly compactionThreshold: number | null
  readonly breakdown: ContextBreakdownView | null
  readonly tokens: SessionTokensView | null
}

export type SessionGoalStatus = 'active' | 'paused' | 'blocked' | 'complete'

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
    readonly compactionThresholdTokens?: number | null
    readonly breakdown: ContextBreakdownView | null
    readonly session: SessionTokensView | null
  } | null
}

export const PLAN_CONTROL_ID = 'plan'
export const PLAN_ENABLED = 'on'
export const PLAN_DISABLED = 'off'
export const GOAL_CONTROL_ID = 'goal'
export const GOAL_ENABLED = 'on'
export const GOAL_DISABLED = 'off'

export const POSTURE_TO_CONTROL: Readonly<Record<ControlsPayload['posture'], string>> = Object.freeze({
  ask: 'manual',
  'auto-edit': 'yolo',
  'full-access': 'auto',
})

export function postureOfControl(value: string): ControlsPayload['posture'] | undefined {
  return (Object.keys(POSTURE_TO_CONTROL) as ControlsPayload['posture'][]).find((p) => POSTURE_TO_CONTROL[p] === value)
}

export function permissionControlOf(posture: ControlsPayload['posture']): SessionConfigControl {
  return {
    id: 'permission',
    label: '姿态',
    purpose: 'permission',
    current: POSTURE_TO_CONTROL[posture] ?? 'manual',
    choices: [
      { value: 'manual', label: '请求批准' },
      { value: 'yolo', label: '帮我批准' },
      { value: 'auto', label: '完全访问权限' },
    ],
  }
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
  const permission = permissionControlOf(controls.posture)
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

export function sessionUsageOf(context: ControlsPayload['context']): SessionUsageView | undefined {
  if (context === null || context === undefined) return undefined
  return {
    used: context.usedTokens,
    size: context.windowTokens,
    compactionThreshold: context.compactionThresholdTokens ?? null,
    breakdown: context.breakdown,
    tokens: context.session,
  }
}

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

export function isToggleControl(control: SessionConfigControl): boolean {
  const values = new Set(control.choices.map((choice) => choice.value))
  return values.size === 2 && values.has('off') && values.has('on')
}

export function chosen(control: SessionConfigControl): string {
  const inForce = control.choices.find((choice) => choice.value === control.current)
  return inForce === undefined ? control.current : labelOf(control, inForce)
}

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

export function sessionControlRows(controls: readonly SessionConfigControl[]): readonly SessionConfigControl[] {
  return [...controls]
    .filter((control) => ORDER.includes(control.purpose))
    .sort((left, right) => rank(left.purpose) - rank(right.purpose))
}

export function formatTokens(value: number): string {
  const scaled = (candidate: number) =>
    candidate >= 100 ? String(Math.round(candidate)) : String(Math.round(candidate * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

const PERCENT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, style: 'percent' })

export function cacheHitRate(tokens: SessionTokensView): number | null {
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite
  return prompt > 0 ? tokens.cacheRead / prompt : null
}

export function levelOf(fraction: number): 'ok' | 'warn' | 'high' | 'critical' {
  if (fraction >= 0.95) return 'critical'
  if (fraction >= 0.9) return 'high'
  if (fraction >= 0.75) return 'warn'
  return 'ok'
}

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
  readonly compactionMark: number | null
  readonly segments: readonly { readonly key: string; readonly tint?: string; readonly width: number }[]
  readonly breakdown: ContextBreakdownView | null
  readonly session: { readonly cacheHitRate: string; readonly tokensSpent: string } | null
}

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
  const threshold = usage.compactionThreshold
  const compactionMark =
    threshold === null || threshold <= 0 || usage.size <= 0 ? null : Math.min(threshold / usage.size, 1)

  return {
    breakdown,
    compactionMark,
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
