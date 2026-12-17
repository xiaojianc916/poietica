import { z } from 'zod'

export const Preferences = z.object({
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  language: z.enum(['zh-CN', 'en']).default('zh-CN'),
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  general: z
    .object({
      sendWithModifier: z.boolean().default(false),
      confirmBeforeDelete: z.boolean().default(true),
      notifyOnCompletion: z.boolean().default(true),
    })
    .prefault({}),
  appearance: z
    .object({
      density: z.enum(['comfortable', 'compact']).default('comfortable'),
      reduceMotion: z.boolean().default(false),
      messageTimestamps: z.boolean().default(false),
    })
    .prefault({}),
  modelPicker: z
    .object({
      hiddenModels: z.array(z.string()).default([]),
      providerOrder: z.array(z.string()).default([]),
    })
    .prefault({}),
  updates: z.object({ autoCheck: z.boolean().default(true) }).prefault({}),
})
export type Preferences = z.infer<typeof Preferences>

export const PreferencesPatch = z.object({
  theme: Preferences.shape.theme.unwrap().optional(),
  language: Preferences.shape.language.unwrap().optional(),
  logLevel: Preferences.shape.logLevel.unwrap().optional(),
  general: Preferences.shape.general.unwrap().partial().optional(),
  appearance: Preferences.shape.appearance.unwrap().partial().optional(),
  modelPicker: Preferences.shape.modelPicker.unwrap().partial().optional(),
  updates: Preferences.shape.updates.unwrap().partial().optional(),
})
export type PreferencesPatch = z.infer<typeof PreferencesPatch>

export const UiStateKey = z.enum([
  'layout',
  'navigation',
  'sidebar.collapsedSections',
  'conversation.drafts',
  'conversation.permissionPosture',
  'review.lastBase',
  'mascot.autoTour',
  'mascot.followPointer',
])
export type UiStateKey = z.infer<typeof UiStateKey>

export type UiStateRestorePhase = 'setup' | 'onDemand' | 'reserved'

export const UI_STATE_RESTORE = {
  layout: { phase: 'setup', owner: 'preferences', note: '侧栏开合 / 宽度、右栏；读失败照常写回' },
  navigation: { phase: 'setup', owner: 'preferences', note: '上次停在哪一页；形状不对留在 defaultRoute' },
  'conversation.drafts': {
    phase: 'setup',
    owner: 'conversation',
    note: '每格草稿与入口页选择器；读失败保持未恢复、不写回，onCoreReady 重试',
  },
  'conversation.permissionPosture': { phase: 'setup', owner: 'conversation', note: '入口页批准方式的持久意图' },
  'mascot.autoTour': { phase: 'onDemand', owner: 'preferences', note: '外观页打开时读' },
  'mascot.followPointer': { phase: 'onDemand', owner: 'preferences', note: '外观页打开时读' },
  'sidebar.collapsedSections': { phase: 'reserved', owner: 'conversation', note: '没有代码读写' },
  'review.lastBase': { phase: 'reserved', owner: 'review', note: '没有代码读写' },
} as const satisfies Record<
  UiStateKey,
  { readonly phase: UiStateRestorePhase; readonly owner: string; readonly note: string }
>

export type SetupUiStateKey = {
  [K in UiStateKey]: (typeof UI_STATE_RESTORE)[K]['phase'] extends 'setup' ? K : never
}[UiStateKey]

export const UiState = z.record(z.string(), z.unknown()).transform((value) => {
  const out: Partial<Record<UiStateKey, unknown>> = {}
  for (const key of UiStateKey.options) {
    if (Object.hasOwn(value, key)) out[key] = value[key]
  }
  return out
})
export type UiState = z.infer<typeof UiState>

export const KeyOverrides = z.record(z.string(), z.string().nullable())
export type KeyOverrides = z.infer<typeof KeyOverrides>
