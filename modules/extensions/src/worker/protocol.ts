import { z } from 'zod'

export const HOST_WORKER_PROTOCOL_VERSION = 1

export const HOST_WORKER_METHODS = {
  hello: 'plugin.hello',
  ready: 'plugin.ready',
  failed: 'plugin.failed',
  log: 'plugin.log',
  init: 'host.init',
  shutdown: 'host.shutdown',
  execute: 'tool.execute',
  progress: 'tool.progress',
  event: 'host.event',
} as const

export const HostWorkerHello = z.object({
  protocolVersion: z.number().int(),
  pluginId: z.string().min(1),
  apiVersion: z.number().int(),
})

export const HostWorkerInit = z.object({
  protocolVersion: z.number().int(),
  pluginId: z.string().min(1),
  dataDir: z.string().min(1),
  events: z.array(z.string()),
  settings: z.record(z.string(), z.unknown()),
})

export const HostWorkerReady = z.object({ tools: z.array(z.string()) })

export const HostWorkerFailed = z.object({ message: z.string() })

export const HostWorkerLog = z.object({
  level: z.enum(['debug', 'info', 'warn', 'error']),
  message: z.string(),
  detail: z.unknown().optional(),
})

export const HostWorkerShutdown = z.object({ reason: z.string() })

export const HostWorkerEvent = z.object({
  name: z.string().min(1),
  payload: z.unknown(),
})

export const HostWorkerToolExecute = z.object({
  callId: z.string().min(1),
  toolName: z.string().min(1),
  input: z.unknown(),
  sessionKey: z.string().optional(),
  workspaceRoot: z.string().optional(),
})

export const HostWorkerToolProgress = z.object({
  callId: z.string().min(1),
  message: z.string(),
  percent: z.number().optional(),
})

export const HostWorkerToolResult = z.object({
  text: z.string(),
  details: z.unknown().optional(),
  isError: z.boolean().optional(),
})

export type HostWorkerInitValue = z.infer<typeof HostWorkerInit>
export type HostWorkerEventValue = z.infer<typeof HostWorkerEvent>
export type HostWorkerToolResultValue = z.infer<typeof HostWorkerToolResult>
export type HostWorkerToolProgressValue = z.infer<typeof HostWorkerToolProgress>

export type HostWorkerLogRecord = z.infer<typeof HostWorkerLog>
