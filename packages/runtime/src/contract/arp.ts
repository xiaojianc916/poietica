import { z } from 'zod'
import { Controls, Interaction, QueueSnapshot, SessionState } from './values'

export const ARP_VERSION = 5

export const arpMethods = {
  hello: 'runtime.hello',
  ping: 'runtime.ping',
  shutdown: 'runtime.shutdown',
  sessionOpen: 'session.open',
  sessionClose: 'session.close',
  sessionPage: 'session.page',
  sessionSnapshot: 'session.snapshot',
  sessionCall: 'session.call',
  engineCall: 'engine.call',
  engineSnapshot: 'engine.snapshot',
  policyCheck: 'policy.check',
  engineRegisterTool: 'engine.registerTool',
  engineRegisterDynamicTool: 'engine.registerDynamicTool',
  engineUnregisterTool: 'engine.unregisterTool',
  toolExecute: 'tool.execute',
  modelsLogin: 'models.login',
  loginAuth: 'login.auth',
  loginProgress: 'login.progress',
  loginPrompt: 'login.prompt',
  loginCancel: 'login.cancel',
} as const

export const arpHelloParams = z.object({
  protocolVersion: z.number().int().positive(),
  coreVersion: z.string().min(1),
})
export type ArpHelloParams = z.infer<typeof arpHelloParams>

export const arpHelloResult = z.object({
  protocolVersion: z.number().int().positive(),
  runtimeVersion: z.string().min(1),
  engineVersion: z.string().min(1),
  capabilities: z.array(z.string().min(1)),
})
export type ArpHelloResult = z.infer<typeof arpHelloResult>

export const arpPingResult = z.object({ at: z.string() })
export type ArpPingResult = z.infer<typeof arpPingResult>

export const arpErrors = {
  protocolMismatch: 'runtime.protocol_mismatch',
} as const

export const arpSessionOpenParams = z.object({
  key: z.string().min(1),
  cwd: z.string().min(1),
  sessionFile: z.string().min(1).nullable(),
  posture: z.enum(['ask', 'auto-edit', 'full-access']),
  model: z.object({ provider: z.string().min(1), id: z.string().min(1) }).nullable(),
  thinking: z.string().min(1).nullable(),
  autoTitle: z.boolean().optional(),
})
export type ArpSessionOpenParams = z.infer<typeof arpSessionOpenParams>

export const arpSessionOpenResult = z.object({
  sessionId: z.string().min(1),
  sessionFile: z.string().min(1),
})
export type ArpSessionOpenResult = z.infer<typeof arpSessionOpenResult>

export const arpSessionPageParams = z.object({
  key: z.string().min(1),
  agentId: z.string().min(1),
  beforeTurnId: z.string().min(1).nullable(),
  throughTurnId: z.string().min(1).optional(),
})
export type ArpSessionPageParams = z.infer<typeof arpSessionPageParams>

export const arpEventParams = z.object({ key: z.string().min(1), event: z.unknown() })
export type ArpEventParams = z.infer<typeof arpEventParams>
export const arpEventMethod = 'runtime.event'
export const arpPortEventMethod = 'runtime.portEvent'
export const arpPortEventParams = z.object({
  port: z.string().min(1),
  event: z.string().min(1),
  data: z.unknown().optional(),
})
export type ArpPortEventParams = z.infer<typeof arpPortEventParams>

export const arpSessionSnapshotResult = z.object({
  state: SessionState,
  busy: z.boolean(),
  queue: QueueSnapshot,
  controls: Controls,
  interactions: z.array(Interaction),
})
export type ArpSessionSnapshotResult = z.infer<typeof arpSessionSnapshotResult>

export const arpSessionControlsResult = z.object({ controls: Controls })
export type ArpSessionControlsResult = z.infer<typeof arpSessionControlsResult>

export const arpSessionQueueResult = z.object({ queue: QueueSnapshot })
export type ArpSessionQueueResult = z.infer<typeof arpSessionQueueResult>

export const arpSessionInteractionsResult = z.object({ interactions: z.array(Interaction) })
export type ArpSessionInteractionsResult = z.infer<typeof arpSessionInteractionsResult>

export const arpSessionCallParams = z.object({
  key: z.string().min(1),
  method: z.string().min(1),
  args: z.array(z.unknown()),
})
export type ArpSessionCallParams = z.infer<typeof arpSessionCallParams>

export const arpEngineCallParams = z.object({
  path: z.array(z.string().min(1)).min(1),
  args: z.array(z.unknown()),
})
export type ArpEngineCallParams = z.infer<typeof arpEngineCallParams>

export const arpEngineSnapshotResult = z.object({
  groupOrder: z.array(z.string()),
  browserRelay: z.unknown().nullable(),
})
export type ArpEngineSnapshotResult = z.infer<typeof arpEngineSnapshotResult>

export const arpEngineRegisterToolParams = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  description: z.string(),
  parametersJsonSchema: z.unknown(),
  approval: z.enum(['read', 'write', 'exec']),
  streamInput: z.boolean().optional(),
})
export type ArpEngineRegisterToolParams = z.infer<typeof arpEngineRegisterToolParams>

export const arpToolExecuteParams = z.object({
  name: z.string().min(1),
  params: z.unknown(),
  cwd: z.string(),
  sessionKey: z.string(),
})
export type ArpToolExecuteParams = z.infer<typeof arpToolExecuteParams>

export const arpPolicyPreset = z.enum(['ask', 'auto-edit', 'full-access'])
export type ArpPolicyPreset = z.infer<typeof arpPolicyPreset>

export const arpPolicyCheckParams = z.object({
  sessionKey: z.string().min(1),
  toolName: z.string().min(1),
  toolCallId: z.string().min(1),
  cwd: z.string().min(1),
  preset: arpPolicyPreset,
  approval: z.enum(['read', 'write', 'exec']).optional(),
  input: z.record(z.string(), z.unknown()),
})
export type ArpPolicyCheckParams = z.infer<typeof arpPolicyCheckParams>

export const arpPolicyDecision = z.object({
  action: z.enum(['allow', 'ask', 'deny']),
  rule: z.string().min(1),
  reason: z.string(),
  risk: z.enum(['low', 'medium', 'high']),
  category: z.string().min(1),
  checkpoint: z.boolean(),
})
export type ArpPolicyDecision = z.infer<typeof arpPolicyDecision>

export const arpLoginParams = z.object({ providerId: z.string().min(1), loginId: z.string().min(1) })
export type ArpLoginParams = z.infer<typeof arpLoginParams>

export const arpLoginAuthParams = z.object({
  loginId: z.string().min(1),
  info: z.object({
    url: z.string(),
    launchUrl: z.string().nullable(),
    code: z.string().nullable(),
    instructions: z.string().nullable(),
  }),
})
export const arpLoginProgressParams = z.object({ loginId: z.string().min(1), message: z.string() })
export const arpLoginPromptParams = z.object({
  loginId: z.string().min(1),
  prompt: z.object({
    message: z.string(),
    placeholder: z.string().nullable(),
    secret: z.boolean(),
    allowEmpty: z.boolean(),
    fallback: z.boolean(),
  }),
})
export const arpLoginCancelParams = z.object({ loginId: z.string().min(1) })
