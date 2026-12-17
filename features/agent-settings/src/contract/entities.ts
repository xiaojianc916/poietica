import {
  Capabilities as CapabilitiesSchema,
  SettingDescriptor as SettingDescriptorSchema,
} from '@poietica/runtime-protocol'
import { z } from 'zod'

export const Capabilities = CapabilitiesSchema
export const SettingDescriptor = SettingDescriptorSchema
export type Capabilities = z.infer<typeof CapabilitiesSchema>
export type SettingDescriptor = z.infer<typeof SettingDescriptorSchema>

export const SettingGroup = z.object({
  id: z.string(),
  label: z.string(),
  settings: z.array(SettingDescriptor),
})
export type SettingGroup = z.infer<typeof SettingGroup>
