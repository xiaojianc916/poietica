import type { Logger } from '@poietica/foundation'
import type { WorkflowRecord, WorkflowService } from './workflows'

export interface WorkflowHandler {
  readonly kind: string
  resume(record: WorkflowRecord): void | Promise<void>
}

export interface ResumeWorkflowsOptions {
  readonly workflows: WorkflowService
  readonly handlers: readonly WorkflowHandler[]
  readonly logger: Logger
  readonly limit?: number
}

export async function resumeWorkflows(o: ResumeWorkflowsOptions): Promise<number> {
  const handlers = new Map(o.handlers.map((handler) => [handler.kind, handler]))
  let resumed = 0
  for (const record of o.workflows.unfinished(o.limit ?? 100)) {
    const handler = handlers.get(record.kind)
    if (handler === undefined) {
      o.logger.warn('workflow has no handler', {
        event: 'core.workflow.handler_missing',
        kind: record.kind,
        id: record.id,
        step: record.step,
      })
      continue
    }
    try {
      await handler.resume(record)
      resumed += 1
    } catch (error) {
      o.logger.warn('workflow resume failed', {
        event: 'core.workflow.resume_failed',
        kind: record.kind,
        id: record.id,
        step: record.step,
        error,
      })
    }
  }
  return resumed
}
