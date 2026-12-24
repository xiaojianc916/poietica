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
  'conversation.drafts',
  'conversation.draftAttachments',
  'conversation.permissionPosture',
  'mascot.autoTour',
  'mascot.followPointer',
])
export type UiStateKey = z.infer<typeof UiStateKey>

export const KeyOverrides = z.record(z.string(), z.string().nullable())
export type KeyOverrides = z.infer<typeof KeyOverrides>
