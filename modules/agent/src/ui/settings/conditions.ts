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
  usageLinesShown: (at) => at('display.usage.enabled') === true,
  requestUsageShown: (at) => {
    if (at('display.usage.enabled') !== true) return false
    const items = at('display.usage.items')
    return Array.isArray(items) && items.some((item) => typeof item === 'string' && item.startsWith('request.'))
  },
  spotlightEnabled: (at) => at('spotlight.experiment.enabled') === true,
}

export function isVisible(condition: string | null, at: SettingLookup): boolean {
  if (condition === null) return true
  return PREDICATES[condition]?.(at) ?? false
}
