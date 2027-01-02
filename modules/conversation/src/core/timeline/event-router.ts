import type { EngineSessionEvent } from '@poietica/runtime/contract'
import type { AgentEvent } from '@poietica/runtime/model'
import { MAIN_AGENT_ID, snapshotOf, submissionErrorText, type TurnState } from '../../contract/conversation'
import type { EventRouter as EventRouterContract, EventRouterDeps } from '../../services/timeline'

interface Runtime {
  state: TurnState['state']
  error: { code: string; message: string } | null
  startedAt: number | null
  cancelRequested: boolean
  seenTurns: Set<string>
}

export class EventRouter implements EventRouterContract {
  private readonly runtime = new Map<string, Runtime>()
  private readonly claimed = new Map<string, Set<string>>()

  constructor(private readonly d: EventRouterDeps) {}

  requestCancel(threadId: string): void {
    this.runtimeOf(threadId).cancelRequested = true
  }

  forget(threadId: string): void {
    this.runtime.delete(threadId)
    this.claimed.delete(threadId)
  }

  has(threadId: string): boolean {
    return this.runtime.has(threadId) || this.claimed.has(threadId)
  }

  turnStateOf(threadId: string): TurnState {
    const rt = this.runtime.get(threadId)
    if (rt === undefined) return { threadId, state: 'idle', error: null, startedAt: null }
    return {
      threadId,
      state: rt.state,
      error: rt.error,
      startedAt: rt.state === 'idle' ? null : rt.startedAt,
    }
  }

  onEvent(threadId: string, event: EngineSessionEvent): void {
    switch (event.type) {
      case 'timeline': {
        this.onTimeline(threadId, event.agentId, event.events)
        break
      }
      case 'timelineReset':
        this.d.hub.reset(threadId, event.agentId)
        break
      case 'state':
        this.onState(threadId, event.state, event.error)
        break
      case 'interactionRequested':
        this.d.emitInteractionRequested({ threadId, interaction: event.interaction })
        this.emitThreadRow(threadId)
        break
      case 'interactionResolved':
        this.d.emitInteractionResolved({ threadId, interactionId: event.interactionId })
        this.emitThreadRow(threadId)
        break
      case 'queue':
        this.d.emitQueue({ threadId, queue: this.d.submissions.queueViewOf(threadId, event.queue) })
        break
      case 'controls':
        this.d.emitControls({ threadId, controls: event.controls })
        this.d.repo.saveControlsSnapshot(threadId, snapshotOf(event.controls))
        if (event.controls.posture !== this.d.repo.get(threadId)?.posture)
          this.d.threads.setPosture(threadId, event.controls.posture)
        break
      case 'contextUsage': {
        this.d.emitContextUsage({ threadId, usage: event.usage })
        const held = this.d.repo.controlsSnapshot(threadId)
        if (held !== null) this.d.repo.saveControlsSnapshot(threadId, { ...held, context: event.usage })
        break
      }
      case 'usage':
        this.d.emitUsageSampled({ threadId, sample: event.usage, at: this.d.clock.now() })
        break
      case 'promptDropped':
        this.d.emitTurnDropped({ threadId, clientTurnId: null, text: event.text })
        break
      case 'queueSettled':
        this.d.submissions.settleQueued(threadId, event.ref, event.outcome)
        break
      case 'sessionTitle':
        /*
         * omp 的自动总结标题替换首句兜底（omp 知识 #17）。**不**改 epoch、不整页重取：
         * 这只是一格标题，线程行原地改写就够了（与 setPosture 同一条规矩）。
         */
        this.d.threads.setTitleFromSession(threadId, event.title, event.source, event.sessionFile)
        break
      case 'sessionMoved':
        this.d.threads.rebindSession(threadId, event.sessionId, event.from, event.to)
        break
      case 'commandOutput':
        this.d.emitCommandOutput({ threadId, text: event.text, tone: event.tone })
        break
      case 'commandsChanged':
        this.d.emitCommandsChanged({ threadId })
        break
      case 'sideTopic':
        this.d.emitSideTopic({ threadId, topic: event.topic })
        break
      case 'sideDelta':
        this.d.emitSideDelta({
          threadId,
          topicId: event.topicId,
          turn: event.turn,
          offset: event.offset,
          delta: event.delta,
        })
        break
      case 'sideNotice':
        this.d.emitSideNotice({ threadId, message: event.message })
        break
    }
  }

  private onTimeline(threadId: string, agentId: string, events: readonly AgentEvent[]): void {
    const stamped = this.d.journal.appendAndStamp(threadId, agentId, events)
    const attributed = agentId === MAIN_AGENT_ID ? this.attributeClientTurn(threadId, stamped) : stamped
    this.d.hub.push(threadId, agentId, attributed)
    this.trackOpenTurns(threadId, agentId, attributed)
    this.notifyRunEdges(threadId, attributed)
  }

  private notifyRunEdges(threadId: string, events: readonly AgentEvent[]): void {
    for (const event of events) {
      if (event.type === 'run.started') {
        this.d.onRunStarted?.({
          threadId,
          turnId: event.run.turnId,
          ...(event.run.clientTurnId === undefined ? {} : { clientTurnId: event.run.clientTurnId }),
        })
      } else if (event.type === 'run.completed') {
        this.d.onRunCompleted?.({ threadId, turnId: event.runId })
      }
    }
  }

  private trackOpenTurns(threadId: string, agentId: string, events: readonly AgentEvent[]): void {
    if (agentId !== MAIN_AGENT_ID) return
    const rt = this.runtimeOf(threadId)
    for (const event of events) {
      if (event.type === 'run.started') rt.seenTurns.add(event.run.turnId)
      else if (event.type === 'run.completed') rt.seenTurns.delete(event.runId)
    }
  }

  private attributeClientTurn(threadId: string, events: readonly AgentEvent[]): readonly AgentEvent[] {
    return events.map((event) => {
      if (event.type !== 'run.started' && event.type !== 'run.queued') return event
      const turnId = event.run.turnId
      const claimedTurns = this.claimed.getOrInsertComputed(threadId, () => new Set<string>())
      if (!claimedTurns.has(turnId)) {
        claimedTurns.add(turnId)
        const claimed = this.d.submissions.claimPendingTurn(threadId)
        if (claimed !== null) this.d.submissions.markTurn(threadId, claimed, turnId)
      }
      const clientTurnId = this.d.submissions.clientTurnIdOf(threadId, turnId)
      return clientTurnId === null ? event : { ...event, run: { ...event.run, clientTurnId } }
    })
  }

  private emitThreadRow(threadId: string): void {
    const row = this.d.repo.get(threadId)
    if (row !== null) this.d.emitThreadUpdated(this.d.threads.threadOf(row))
  }

  private runtimeOf(threadId: string): Runtime {
    let rt = this.runtime.get(threadId)
    if (rt === undefined) {
      rt = {
        state: 'idle',
        error: null,
        startedAt: null,
        cancelRequested: false,
        seenTurns: new Set(),
      }
      this.runtime.set(threadId, rt)
    }
    return rt
  }

  private onState(threadId: string, state: TurnState['state'], error: { code: string; message: string } | null): void {
    const rt = this.runtimeOf(threadId)
    const previous = rt.state
    if (error?.code === 'runtime.worker_exited' && previous === 'running') {
      const turnId = [...rt.seenTurns].at(-1)
      if (turnId !== undefined) {
        rt.seenTurns.clear()
        const events = this.d.journal.appendAndStamp(threadId, 'main', [
          {
            type: 'run.completed',
            durability: 'committed',
            schema: 1,
            at: new Date(this.d.clock.now()).toISOString(),
            runId: turnId,
            outcome: 'interrupted',
          },
        ])
        this.d.hub.push(threadId, 'main', events)
      }
    }
    rt.state = state
    rt.error = error
    if (state === 'running' && previous !== 'running' && previous !== 'awaiting') rt.startedAt = this.d.clock.now()
    this.d.emitTurnState({
      threadId,
      state,
      error,
      startedAt: state === 'idle' ? null : rt.startedAt,
    })
    const finished = (previous === 'running' || previous === 'awaiting') && state === 'idle'
    if (finished) this.d.repo.update(threadId, { updatedAt: this.d.clock.now() })

    const row = this.d.repo.get(threadId)
    if (row !== null) this.d.emitThreadUpdated(this.d.threads.threadOf(row))
    if (finished) this.settle(threadId, rt, error)
  }

  private settle(threadId: string, rt: Runtime, error: { code: string; message: string } | null): void {
    const outcome: 'completed' | 'cancelled' | 'failed' =
      error !== null ? 'failed' : rt.cancelRequested ? 'cancelled' : 'completed'
    rt.startedAt = null
    this.d.emitTurnSettled({ threadId, clientTurnId: this.d.submissions.activeClientTurnId(threadId), outcome, error })
    this.d.submissions.settleUnstarted(
      threadId,
      error ??
        (rt.cancelRequested
          ? { code: 'conversation.submit_cancelled', message: submissionErrorText('conversation.submit_cancelled') }
          : { code: 'conversation.submit_dropped', message: submissionErrorText('conversation.submit_dropped') }),
    )
    rt.cancelRequested = false
  }
}
