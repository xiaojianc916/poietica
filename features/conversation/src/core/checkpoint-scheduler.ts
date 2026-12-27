import { type AgentEvent, turnOrdinal } from '@poietica/agent-model'
import type { Checkpoint } from '@poietica/feature-checkpoints/contract'
import type { CheckpointService } from '@poietica/feature-checkpoints/core-api'
import type { JournalService } from '@poietica/feature-journal/core-api'
import type { Logger } from '@poietica/foundation'

interface ThreadLookup {
  get(threadId: string): { readonly workspaceId: string } | null
}

interface WorkspaceLookup {
  get(workspaceId: string): { readonly path: string } | null
}

export interface CheckpointSchedulerDeps {
  readonly threads: ThreadLookup
  readonly workspaces: WorkspaceLookup
  readonly checkpoints: CheckpointService
  readonly journal: Pick<JournalService, 'append'>
  readonly logger: Logger
  readonly emitTurnChanges?: (p: { readonly threadId: string; readonly turn: number }) => void
}

export interface CheckpointScheduler {
  beginTurn(p: { readonly threadId: string; readonly clientTurnId: string }): Promise<void>
  onRunStarted(p: { readonly threadId: string; readonly turnId: string; readonly clientTurnId?: string }): void
  onRunCompleted(p: { readonly threadId: string; readonly turnId: string }): void
  atTurnSettled(threadId: string): void
  forgetThread(threadId: string): void
}

interface PendingStart {
  readonly runId: string
  readonly checkpoint: Promise<Checkpoint | null>
}

interface ActiveTurn {
  readonly turn: number
  readonly turnId: string
  readonly start: Promise<Checkpoint | null>
  ended: boolean
}

export function createCheckpointScheduler(d: CheckpointSchedulerDeps): CheckpointScheduler {
  const pendingStarts = new Map<string, PendingStart[]>()
  const activeTurns = new Map<string, ActiveTurn[]>()
  const lastSnapshots = new Map<string, Promise<Checkpoint | null>>()

  const workspaceRootOf = (threadId: string): string | null => {
    const thread = d.threads.get(threadId)
    if (thread === null) return null
    return d.workspaces.get(thread.workspaceId)?.path ?? null
  }

  const journalCheckpoint = (threadId: string, checkpoint: Checkpoint): void => {
    const event: AgentEvent = {
      schema: 1,
      at: new Date().toISOString(),
      durability: 'committed',
      type: 'checkpoint.created',
      checkpointId: checkpoint.id,
      workspaceRoot: checkpoint.workspaceRoot,
      reason: checkpoint.reason,
      ...(checkpoint.label === undefined ? {} : { label: checkpoint.label }),
      ...(checkpoint.turn === undefined ? {} : { turn: checkpoint.turn }),
    }
    try {
      d.journal.append(threadId, 'main', [event])
    } catch (error) {
      d.logger.error('checkpoint event not journaled', {
        event: 'checkpoint.journal.failed',
        traceId: threadId,
        error,
      })
    }
  }

  const createLogged = async (input: Parameters<CheckpointService['create']>[0]): Promise<Checkpoint | null> => {
    try {
      const checkpoint = await d.checkpoints.create(input)
      if (checkpoint !== null && input.threadId !== undefined) journalCheckpoint(input.threadId, checkpoint)
      return checkpoint
    } catch (error) {
      d.logger.warn('checkpoint failed', {
        event: 'checkpoint.failed',
        threadId: input.threadId,
        reason: input.reason,
        error,
      })
      return null
    }
  }

  const takePendingStart = (threadId: string, clientTurnId: string | undefined): Promise<Checkpoint | null> | null => {
    const pending = pendingStarts.get(threadId)
    if (pending === undefined || pending.length === 0) return null
    const index = clientTurnId === undefined ? 0 : pending.findIndex((entry) => entry.runId === clientTurnId)
    if (index < 0) return null
    const picked = pending.splice(index, 1)[0]
    if (pending.length === 0) pendingStarts.delete(threadId)
    return picked?.checkpoint ?? null
  }

  const finishTurn = (threadId: string, workspaceRoot: string, active: ActiveTurn): Promise<Checkpoint | null> => {
    if (active.ended) return Promise.resolve(null)
    active.ended = true
    const run = (async (): Promise<Checkpoint | null> => {
      const start = await active.start
      if (start === null) return null
      const end = await createLogged({
        workspaceRoot,
        reason: 'turn_end',
        threadId,
        turn: active.turn,
        startId: start.id,
      })
      if (end !== null) d.emitTurnChanges?.({ threadId, turn: active.turn })
      return end
    })().finally(() => {
      const list = activeTurns.get(threadId)
      if (list === undefined) return
      const remaining = list.filter((entry) => entry !== active)
      if (remaining.length === 0) activeTurns.delete(threadId)
      else activeTurns.set(threadId, remaining)
    })
    lastSnapshots.set(threadId, run)
    return run
  }

  return {
    async beginTurn(p) {
      const workspaceRoot = workspaceRootOf(p.threadId)
      if (workspaceRoot === null) return
      const checkpoint = createLogged({
        workspaceRoot,
        reason: 'turn_start',
        threadId: p.threadId,
      })
      const list = pendingStarts.get(p.threadId) ?? []
      list.push({ runId: p.clientTurnId, checkpoint })
      pendingStarts.set(p.threadId, list)
      await checkpoint
    },

    onRunStarted(p) {
      const workspaceRoot = workspaceRootOf(p.threadId)
      if (workspaceRoot === null) return
      const turn = turnOrdinal(p.turnId)
      if (turn <= 0) return
      const active = activeTurns.get(p.threadId) ?? []
      if (active.some((entry) => entry.turn === turn && !entry.ended)) return
      const start =
        takePendingStart(p.threadId, p.clientTurnId) ??
        lastSnapshots.get(p.threadId) ??
        createLogged({ workspaceRoot, reason: 'turn_start', threadId: p.threadId, turn })
      active.push({ turn, turnId: p.turnId, start, ended: false })
      activeTurns.set(p.threadId, active)
      lastSnapshots.set(p.threadId, start)
    },

    onRunCompleted(p) {
      const workspaceRoot = workspaceRootOf(p.threadId)
      if (workspaceRoot === null) return
      const active = activeTurns.get(p.threadId)?.find((entry) => entry.turnId === p.turnId && !entry.ended)
      if (active === undefined) return
      void finishTurn(p.threadId, workspaceRoot, active)
    },

    atTurnSettled(threadId) {
      pendingStarts.delete(threadId)
      const workspaceRoot = workspaceRootOf(threadId)
      if (workspaceRoot === null) {
        activeTurns.delete(threadId)
        lastSnapshots.delete(threadId)
        return
      }
      for (const active of [...(activeTurns.get(threadId) ?? [])]) {
        if (!active.ended) void finishTurn(threadId, workspaceRoot, active)
      }
    },

    forgetThread(threadId) {
      pendingStarts.delete(threadId)
      activeTurns.delete(threadId)
      lastSnapshots.delete(threadId)
    },
  }
}
