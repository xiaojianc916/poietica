import { invariant } from '@poietica/foundation'
import { z } from 'zod'

export const ModelRef = z.object({ provider: z.string().min(1), id: z.string().min(1) })
export type ModelRef = z.infer<typeof ModelRef>

export const Posture = z.enum(['ask', 'auto-edit', 'full-access'])
export type Posture = z.infer<typeof Posture>

export const ThinkingLevel = z.string().min(1)
export const DeliverAs = z.enum(['turn', 'steer', 'followUp'])
export type DeliverAs = z.infer<typeof DeliverAs>

export const SessionState = z.enum(['idle', 'running', 'awaiting'])
export type SessionState = z.infer<typeof SessionState>

export const QueueItem = z.object({
  id: z.string(),
  text: z.string(),
  deliverAs: z.enum(['steer', 'followUp']),
  createdAt: z.number().int(),
  ref: z.string().optional(),
})
export const QueueSnapshot = z.object({
  items: z.array(QueueItem),
  modes: z.object({
    steer: z.enum(['all', 'one-at-a-time']),
    followUp: z.enum(['all', 'one-at-a-time']),
  }),
})
export type QueueSnapshot = z.infer<typeof QueueSnapshot>

export const ContextUsageBreakdown = z.object({
  systemPrompt: z.number().int(),
  systemContext: z.number().int(),
  systemTools: z.number().int(),
  skills: z.number().int(),
  messages: z.number().int(),
})
export type ContextUsageBreakdown = z.infer<typeof ContextUsageBreakdown>

export const SessionTokenUsage = z.object({
  input: z.number().int(),
  output: z.number().int(),
  cacheRead: z.number().int(),
  cacheWrite: z.number().int(),
  total: z.number().int(),
})
export type SessionTokenUsage = z.infer<typeof SessionTokenUsage>

export const ContextUsage = z.object({
  usedTokens: z.number().int(),
  windowTokens: z.number().int(),
  compactionThresholdTokens: z.number().int().nullish(),
  breakdown: ContextUsageBreakdown.nullable(),
  session: SessionTokenUsage.nullable(),
})
export type ContextUsage = z.infer<typeof ContextUsage>

export const SessionGoalSnapshot = z.object({
  objective: z.string(),
  completionCriterion: z.string().nullable(),
  status: z.enum(['active', 'paused', 'blocked', 'complete']),
  turnsUsed: z.number().int(),
  tokensUsed: z.number().int(),
  wallClockMs: z.number(),
})
export type SessionGoalSnapshot = z.infer<typeof SessionGoalSnapshot>

export const Controls = z.object({
  model: z.object({
    current: ModelRef.nullable(),
    choices: z.array(z.object({ ref: ModelRef, label: z.string(), reasoning: z.boolean(), images: z.boolean() })),
  }),
  thinking: z.object({
    current: z.string().nullable(),
    choices: z.array(z.object({ id: z.string(), label: z.string() })),
  }),
  posture: Posture,
  planMode: z.boolean(),
  goal: z.string().nullable(),
  goalSnapshot: SessionGoalSnapshot.nullish(),
  available: z.object({ plan: z.boolean(), goal: z.boolean() }),
  context: ContextUsage.nullable(),
})
export type Controls = z.infer<typeof Controls>

const InteractionBase = z.object({
  id: z.string(),
  createdAt: z.number().int(),
  timeoutAt: z.number().int().nullable(),
})
export const Interaction = z.discriminatedUnion('kind', [
  InteractionBase.extend({
    kind: z.literal('approval'),
    tool: z.string(),
    title: z.string(),
    detail: z.string(),
    allowSessionScope: z.boolean(),
    risk: z.enum(['low', 'medium', 'high']).optional(),
    rule: z.string().optional(),
    category: z.string().optional(),
    reason: z.string().optional(),
  }),
  InteractionBase.extend({
    kind: z.literal('question'),
    questions: z.array(
      z.object({
        id: z.string(),
        prompt: z.string(),
        context: z.string().optional(),
        header: z.string().optional(),
        multiple: z.boolean(),
        allowCustom: z.boolean(),
        options: z.array(z.object({ id: z.string(), label: z.string(), description: z.string().nullable() })),
      }),
    ),
  }),
  InteractionBase.extend({ kind: z.literal('select'), title: z.string(), options: z.array(z.string()) }),
  InteractionBase.extend({
    kind: z.literal('input'),
    title: z.string(),
    placeholder: z.string().nullable(),
    multiline: z.boolean(),
  }),
  InteractionBase.extend({ kind: z.literal('confirm'), title: z.string(), message: z.string() }),
  InteractionBase.extend({
    kind: z.literal('plan'),
    title: z.string(),
    planFilePath: z.string(),
    planMarkdown: z.string(),
  }),
])
export type Interaction = z.infer<typeof Interaction>

export const InteractionAnswer = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('approval'),
    decision: z.enum(['approve', 'reject']),
    scope: z.enum(['once', 'session']),
    feedback: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('question'),
    answers: z.record(z.string(), z.object({ selected: z.array(z.string()), custom: z.string().nullable() })),
  }),
  z.object({ kind: z.literal('select'), value: z.string().nullable() }),
  z.object({ kind: z.literal('input'), value: z.string().nullable() }),
  z.object({ kind: z.literal('confirm'), value: z.boolean() }),
  z.object({
    kind: z.literal('plan'),
    decision: z.enum(['approve', 'reject', 'revise']),
    feedback: z.string().nullable(),
  }),
  z.object({ kind: z.literal('dismiss') }),
])
export type InteractionAnswer = z.infer<typeof InteractionAnswer>

export const UsageSample = z.object({
  provider: z.string(),
  model: z.string(),
  input: z.number().int(),
  output: z.number().int(),
  cacheRead: z.number().int(),
  cacheWrite: z.number().int(),
  cost: z.number(),
  at: z.number().int(),
})
export type UsageSample = z.infer<typeof UsageSample>

export const ProviderApi = z.enum(['openai-completions', 'openai-responses', 'anthropic-messages'])
export type ProviderApi = z.infer<typeof ProviderApi>

export const ProviderInfo = z.object({
  id: z.string(),
  name: z.string(),
  configured: z.boolean(),
  custom: z.boolean(),
  authKind: z.enum(['api_key', 'none']),
  docsUrl: z.string().nullable(),
  api: ProviderApi.nullable(),
  baseUrl: z.string().nullable(),
})
export const LoginProvider = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
  available: z.boolean(),
  authenticated: z.boolean(),
  account: z.string().nullable(),
  issuesApiKey: z.boolean(),
})
export const LoginIdentity = z.object({
  kind: z.enum(['oauth', 'api_key']),
  email: z.string().nullable(),
  orgName: z.string().nullable(),
})
export const ModelRoleInfo = z.object({
  role: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  section: z.enum(['chat', 'kind']),
  selector: z.string().nullable(),
  candidates: z.array(z.object({ selector: z.string(), label: z.string() })),
  fallback: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('role'), role: z.string() }),
    z.object({ kind: z.literal('conversation') }),
    z.object({ kind: z.literal('auto'), model: z.string().nullable() }),
  ]),
})
export const ModelInfo = z.object({
  provider: z.string(),
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  contextWindow: z.number().int().nullable(),
  reasoning: z.boolean(),
  vision: z.boolean(),
})
export const SettingOption = z.object({
  value: z.string(),
  label: z.string(),
  description: z.string().nullable(),
})
export type SettingOption = z.infer<typeof SettingOption>

export const SettingSection = z.enum(['memory', 'persona'])
export type SettingSection = z.infer<typeof SettingSection>

export const SettingDescriptor = z.object({
  path: z.string(),
  group: z.string(),
  groupLabel: z.string(),
  label: z.string(),
  description: z.string(),
  type: z.enum(['boolean', 'enum', 'number', 'string']),
  options: z.array(SettingOption).nullable(),
  value: z.unknown(),
  defaultValue: z.unknown(),
  warning: z.string().nullable(),
  condition: z.string().nullable(),
  owned: z.boolean(),
  section: SettingSection.nullable(),
  secret: z.boolean(),
  hasValue: z.boolean(),
})
export type SettingDescriptor = z.infer<typeof SettingDescriptor>
export const SkillInfo = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  source: z.enum(['builtin', 'user', 'project']),
  enabled: z.boolean(),
  path: z.string(),
})
export const McpServerInfo = z.object({
  name: z.string(),
  transport: z.enum(['stdio', 'http', 'sse']),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()),
})
export const McpStatus = z.object({
  name: z.string(),
  state: z.enum(['connecting', 'connected', 'failed', 'disabled']),
  toolCount: z.number().int(),
  error: z.string().nullable(),
})
export const McpCatalogEntry = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string(),
  description: z.string(),
  homepage: z.string().nullable(),
  sourceType: z.enum(['remote', 'package']),
  useCount: z.number().int(),
  verified: z.boolean(),
  inputs: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      required: z.boolean(),
      sensitive: z.boolean(),
      defaultValue: z.string().nullable(),
      description: z.string().nullable(),
    }),
  ),
  warnings: z.array(z.string()),
  config: z.record(z.string(), z.unknown()),
})
export const PluginInfo = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  source: z.string(),
})
export const MarketplaceEntry = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  description: z.string(),
  installed: z.boolean(),
})
export const PluginMarketplaceInfo = z.object({
  name: z.string(),
  sourceType: z.enum(['github', 'git', 'url', 'local']),
  sourceUri: z.string(),
  updatedAt: z.string(),
})
export const SlashCommand = z.object({
  name: z.string().min(1),
  aliases: z.array(z.string()),
  description: z.string().nullable(),
  hint: z.string().nullable(),
  source: z.enum(['builtin', 'extension', 'custom', 'mcp_prompt', 'file']),
  subcommands: z.array(z.object({ name: z.string(), description: z.string().nullable() })),
})
export type SlashCommand = z.infer<typeof SlashCommand>

export const CommandOutputTone = z.enum(['info', 'success', 'warning', 'error'])
export type CommandOutputTone = z.infer<typeof CommandOutputTone>

export const Capabilities = z.object({ computerUse: z.boolean(), browserControl: z.boolean() })

export const SideTurnStatus = z.enum(['running', 'complete', 'cancelled', 'error', 'interrupted'])
export type SideTurnStatus = z.infer<typeof SideTurnStatus>

export const SideTurn = z.object({
  question: z.string(),
  answer: z.string(),
  status: SideTurnStatus,
  createdAt: z.number(),
  updatedAt: z.number(),
  error: z.string().nullable(),
})
export type SideTurn = z.infer<typeof SideTurn>

export const SideTopic = z.object({
  id: z.string().min(1),
  leafId: z.string().nullable(),
  turns: z.array(SideTurn).min(1),
})
export type SideTopic = z.infer<typeof SideTopic>

export function latestSideTurn(topic: SideTopic): SideTurn {
  const turn = topic.turns.at(-1)
  invariant(turn !== undefined, `side topic ${topic.id} has no turns`)
  return turn
}
