import { ModelRef, Posture } from '@poietica/runtime/contract'
import { z } from 'zod'

export const ScheduleUnit = z.enum(['minute', 'hourly', 'daily', 'weekly', 'monthly', 'yearly'])
export type ScheduleUnit = z.infer<typeof ScheduleUnit>

const weekday = z.number().int().min(1).max(7)

export const ScheduleRule = z.object({
  unit: ScheduleUnit,
  interval: z.number().int().min(1).max(200),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  anchorAt: z.number().int(),
  weekdays: z.array(weekday).optional(),
  monthDays: z.array(z.number().int().min(1).max(31)).optional(),
  months: z.array(z.number().int().min(1).max(12)).optional(),
  monthlyMode: z.enum(['date', 'weekday']).optional(),
})
export type ScheduleRule = z.infer<typeof ScheduleRule>

export const Schedule = z.object({
  cron: z.string().trim().min(1).nullable(),
  at: z.number().int().nullable().default(null),
  timeZone: z.string().min(1),
  rule: ScheduleRule.nullable().optional(),
})
export type Schedule = z.infer<typeof Schedule>

export const ScheduleProblem = z.enum(['unreadable', 'never_runs', 'too_frequent', 'time_zone', 'in_past', 'conflict'])
export type ScheduleProblem = z.infer<typeof ScheduleProblem>

export const ThreadMode = z.enum(['new', 'continue'])
export type ThreadMode = z.infer<typeof ThreadMode>

export const NotifyPolicy = z.enum(['always', 'attention', 'never'])
export type NotifyPolicy = z.infer<typeof NotifyPolicy>

export const DEFAULT_RUN_TIMEOUT_SECONDS = 600
export const MIN_RUN_TIMEOUT_SECONDS = 30
export const MAX_RUN_TIMEOUT_SECONDS = 24 * 60 * 60

export const RunTimeoutSeconds = z
  .number()
  .int()
  .refine(
    (seconds) => seconds === 0 || (seconds >= MIN_RUN_TIMEOUT_SECONDS && seconds <= MAX_RUN_TIMEOUT_SECONDS),
    `timeoutSeconds 须为 0（不限时）或 ${MIN_RUN_TIMEOUT_SECONDS}-${MAX_RUN_TIMEOUT_SECONDS} 秒`,
  )

const automationFields = {
  title: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(20_000),
  schedule: Schedule,
  workspaceId: z.string(),
  posture: Posture,
  model: ModelRef.nullable(),
  thinking: z.string().nullable(),
  threadMode: ThreadMode,
  threadId: z.string().min(1).nullable(),
  notify: NotifyPolicy,
  catchUp: z.boolean(),
  maxRuns: z.number().int().positive().nullable().optional(),
  endAt: z.number().int().nullable().optional(),
  timeoutSeconds: RunTimeoutSeconds.nullable().optional(),
}

export const AutomationDraft = z.object({
  ...automationFields,
  posture: automationFields.posture.default('auto-edit'),
  model: automationFields.model.default(null),
  thinking: automationFields.thinking.default(null),
  threadMode: automationFields.threadMode.default('new'),
  threadId: automationFields.threadId.default(null),
  notify: automationFields.notify.default('attention'),
  catchUp: automationFields.catchUp.default(true),
})
export type AutomationDraft = z.infer<typeof AutomationDraft>

export const AutomationPatch = z.object(automationFields).partial()
export type AutomationPatch = z.infer<typeof AutomationPatch>

export const RunOutcome = z.enum(['running', 'awaiting', 'succeeded', 'failed', 'cancelled', 'skipped'])
export type RunOutcome = z.infer<typeof RunOutcome>

export const RunTrigger = z.enum(['schedule', 'manual', 'catch_up'])
export type RunTrigger = z.infer<typeof RunTrigger>

export const AutomationDispatch = z.enum(['idle', 'claimed', 'dispatched', 'failed_to_dispatch'])
export type AutomationDispatch = z.infer<typeof AutomationDispatch>

export const RunDispatch = z.enum(['claimed', 'dispatched', 'failed_to_dispatch'])
export type RunDispatch = z.infer<typeof RunDispatch>

export const AutomationRun = z.object({
  id: z.string(),
  automationId: z.string(),
  threadId: z.string().nullable(),
  trigger: RunTrigger,
  scheduledFor: z.number().int().nullable(),
  startedAt: z.number().int(),
  settledAt: z.number().int().nullable(),
  outcome: RunOutcome,
  message: z.string().nullable(),
  summary: z.string().nullable(),
  attention: z.boolean(),
  dispatchStatus: RunDispatch,
  attempts: z.number().int().nonnegative(),
})
export type AutomationRun = z.infer<typeof AutomationRun>

export const Automation = AutomationDraft.extend({
  schedule: Schedule.extend({ rule: ScheduleRule.nullable() }),
  timeoutSeconds: RunTimeoutSeconds,
  maxRuns: z.number().int().positive().nullable(),
  endAt: z.number().int().nullable(),
  id: z.string(),
  enabled: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  nextRunAt: z.number().int().nullable(),
  issue: z.string().nullable(),
  runCount: z.number().int().nonnegative(),
  dispatchStatus: AutomationDispatch,
  dispatchAttempts: z.number().int().nonnegative(),
  retryAt: z.number().int().nullable(),
  lastError: z.string().nullable(),
  lastRun: AutomationRun.nullable(),
})
export type Automation = z.infer<typeof Automation>

export const AutomationAttention = z.object({
  automationId: z.string(),
  runId: z.string(),
  threadId: z.string().nullable(),
  title: z.string(),
  body: z.string(),
})
export type AutomationAttention = z.infer<typeof AutomationAttention>
