import { z } from 'zod'

export const HOST_WORKER_PROTOCOL_VERSION = 1

export const HOST_WORKER_METHODS = {
  hello: 'plugin.hello',
  ready: 'plugin.ready',
  failed: 'plugin.failed',
  log: 'plugin.log',
  init: 'host.init',
  shutdown: 'host.shutdown',
} as const

export const HostWorkerHello = z.object({
  protocolVersion: z.number().int(),
  pluginId: z.string().min(1),
  apiVersion: z.number().int(),
})

export const HostWorkerInit = z.object({
  protocolVersion: z.number().int(),
  pluginId: z.string().min(1),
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

export type HostWorkerLogRecord = z.infer<typeof HostWorkerLog>
