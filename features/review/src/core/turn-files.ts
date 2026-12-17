import type { Logger } from '@poietica/foundation'
import type { TurnRewind } from './rewind'

export interface TurnFileFact {
  readonly threadId: string
  readonly turn: number
  readonly path: string
  readonly before: string | null
  readonly after: string | null
}

export interface TurnFileLedgerDeps {
  readonly rewind: TurnRewind
  readonly workspaceIdOf: (threadId: string) => string | null
  readonly pathOf: (workspaceId: string) => string
  readonly logger: Logger
}

export interface TurnFileLedger {
  record(fact: TurnFileFact): void
}

export function createTurnFileLedger(d: TurnFileLedgerDeps): TurnFileLedger {
  return {
    record(fact) {
      const workspaceId = d.workspaceIdOf(fact.threadId)
      if (workspaceId === null) {
        d.logger.warn('turn file change for a removed thread', { threadId: fact.threadId, path: fact.path })
        return
      }
      let workspaceRoot: string
      try {
        workspaceRoot = d.pathOf(workspaceId)
      } catch (e) {
        d.logger.warn('turn file change for an unusable workspace', {
          threadId: fact.threadId,
          workspaceId,
          error: String(e),
        })
        return
      }
      d.rewind.record({ ...fact, workspaceRoot })
    },
  }
}
