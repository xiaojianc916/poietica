import { defineContract, defineMethod } from '@poietica/contract-kit'
import { z } from 'zod'
import { DayKey, MessageCountDay, ModelDay, TokenDay } from './entities'
import { usageErrors } from './errors'

export * from './entities'
export { usageErrors } from './errors'

const MAX_RANGE_DAYS = 400
const DayRange = z
  .object({ from: DayKey, to: DayKey })
  .refine((range) => range.from <= range.to, { message: 'from 不能晚于 to' })
  .refine((range) => (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 < MAX_RANGE_DAYS, {
    message: `日期跨度不能超过 ${MAX_RANGE_DAYS} 天`,
  })

export const usageContract = defineContract({
  id: 'usage',
  namespaces: ['usage'],
  methods: [
    defineMethod({
      name: 'usage.tokenDays',
      owner: 'core',
      params: DayRange,
      result: z.object({ days: z.array(TokenDay) }),
      description: '按天汇总 token',
    }),
    defineMethod({
      name: 'usage.modelDays',
      owner: 'core',
      params: DayRange,
      result: z.object({ rows: z.array(ModelDay) }),
      description: '按天按模型汇总 token',
    }),
    defineMethod({
      name: 'usage.messageCount',
      owner: 'core',
      params: DayRange,
      result: z.object({ days: z.array(MessageCountDay) }),
      description: '按天统计用户发出的消息数',
    }),
  ],
  notifications: [],
  errors: usageErrors,
})
