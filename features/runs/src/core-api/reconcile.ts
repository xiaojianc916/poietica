import type { Clock, Logger } from '@poietica/foundation'
import type { AgentEvent } from '@poietica/runtime/model'

export interface ReconcileJournalPort {
  readTyped(
    threadId: string,
    agentId: string,
    types: readonly AgentEvent['type'][],
    limit?: number,
  ): readonly AgentEvent[]
  append(threadId: string, agentId: string, events: readonly AgentEvent[]): number
}

export interface ReconcileInterruptedRunsOptions {
  readonly threadIds: readonly string[]
  readonly journal: ReconcileJournalPort
  readonly clock: Clock
  readonly logger: Logger
}

function openRunIds(events: readonly AgentEvent[]): string[] {
  const open = new Set<string>()
  for (const event of events) {
    if (event.type === 'run.started' && event.runId !== undefined) open.add(event.runId)
    else if (event.type === 'run.completed') open.delete(event.runId)
  }
  return [...open]
}

export async function reconcileInterruptedRuns(o: ReconcileInterruptedRunsOptions): Promise<number> {
  let reconciled = 0
  for (const threadId of o.threadIds) {
    const events = o.journal.readTyped(threadId, 'main', ['run.started', 'run.completed'], 50_000)
    const open = openRunIds(events)
    if (open.length === 0) continue
    const at = new Date(o.clock.now()).toISOString()
    for (const runId of open) {
      try {
        o.journal.append(threadId, 'main', [
          {
            schema: 1,
            at,
            durability: 'committed',
            type: 'run.completed',
            runId,
            outcome: 'interrupted',
            endedAt: at,
          },
        ])
        reconciled += 1
      } catch (error) {
        o.logger.warn('interrupted run reconcile failed', { threadId, runId, error: String(error) })
      }
    }
  }
  return reconciled
}
