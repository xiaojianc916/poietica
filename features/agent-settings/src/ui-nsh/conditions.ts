/*
 * 条件可见性（照 ui/settings-conditions.ts）：引擎只搬判据的名字，求值用界面上这份目录的 `value`。
 * 逐条抄自上游 `@oh-my-pi/pi-coding-agent` 的 `config/settings-ui.ts` 的 `CONDITIONS`。
 * 认不出的名字一律不显示 —— 这是本模块唯一的降级方向。
 *
 * 与 DOM 版分开：`macOS` 判据要读 `navigator`，nsh 侧没有它的类型；外壳是 Windows 应用，
 * 这条判据在这里恒为假，与 DOM 版在 Windows 上的结果一致。
 */

/** 目录里按路径取此刻的值；只有非凭据的格子有值。 */
export type SettingLookup = (path: string) => unknown

const PREDICATES: Readonly<Record<string, (value: SettingLookup) => boolean>> = {
  advisorEnabled: (at) => at('advisor.enabled') === true,
  hindsightActive: (at) => at('memory.backend') === 'hindsight',
  mnemopiActive: (at) => at('memory.backend') === 'mnemopi',
  autolearnActive: (at) => at('autolearn.enabled') === true,
  autoThinkingActive: (at) => at('defaultThinkingLevel') === 'auto',
  usageAwareFallbackEnabled: (at) => at('retry.usageAwareFallback') === true,
  planModeEnabled: (at) => Boolean(at('plan.enabled')),
  planAutosaveEnabled: (at) => Boolean(at('plan.enabled')) && Boolean(at('plan.autosave')),
}

/** 没有条件就是显示；有条件而认不出就是不知道，不知道就不显示。 */
export function isVisible(condition: string | null, at: SettingLookup): boolean {
  if (condition === null) return true
  return PREDICATES[condition]?.(at) ?? false
}
