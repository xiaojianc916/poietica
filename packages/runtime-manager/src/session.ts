import type { TranscriptPage } from '@poietica/agent-model'
import type { Disposable } from '@poietica/foundation'
import type {
  Controls,
  EngineSession,
  EngineSessionEvent,
  Interaction,
  InteractionAnswer,
  ModelRef,
  OpenSessionSpec,
  PageOptions,
  Posture,
  QueueSnapshot,
  SessionState,
  SideTopic,
  SlashCommand,
  SubmitInput,
} from '@poietica/runtime-protocol'
import {
  arpMethods,
  arpSessionControlsResult,
  arpSessionInteractionsResult,
  arpSessionQueueResult,
  arpSessionSnapshotResult,
} from '@poietica/runtime-protocol'

type Request = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>

export class ArpSession implements EngineSession {
  sessionId: string
  sessionFile: string
  private stateValue: SessionState
  private busyValue: boolean
  private queueValue: QueueSnapshot
  private controlsValue: Controls
  private interactionsValue: Interaction[]
  private readonly listeners = new Set<(event: EngineSessionEvent) => void>()
  private disposed = false

  private constructor(
    private readonly key: string,
    private readonly request: Request,
    opened: { sessionId: string; sessionFile: string },
    snapshot: ReturnType<typeof arpSessionSnapshotResult.parse>,
    private readonly onError: (error: unknown) => void,
  ) {
    this.sessionId = opened.sessionId
    this.sessionFile = opened.sessionFile
    this.stateValue = snapshot.state
    this.busyValue = snapshot.busy
    this.queueValue = snapshot.queue
    this.controlsValue = snapshot.controls
    this.interactionsValue = [...snapshot.interactions]
  }

  static async open(o: {
    spec: OpenSessionSpec
    request: Request
    onError: (error: unknown) => void
  }): Promise<ArpSession> {
    const opened = (await o.request(arpMethods.sessionOpen, o.spec)) as { sessionId: string; sessionFile: string }
    const snapshot = arpSessionSnapshotResult.parse(await o.request(arpMethods.sessionSnapshot, { key: o.spec.key }))
    return new ArpSession(o.spec.key, o.request, opened, snapshot, o.onError)
  }

  state(): SessionState {
    return this.stateValue
  }

  isBusy(): boolean {
    return this.busyValue
  }

  subscribe(listener: (event: EngineSessionEvent) => void): Disposable {
    this.listeners.add(listener)
    return { dispose: () => this.listeners.delete(listener) }
  }

  rebind(other: ArpSession): void {
    this.sessionId = other.sessionId
    this.sessionFile = other.sessionFile
    this.stateValue = other.stateValue
    this.busyValue = other.busyValue
    this.queueValue = other.queueValue
    this.controlsValue = other.controlsValue
    this.interactionsValue = [...other.interactionsValue]
    this.dispatch({
      type: 'state',
      state: this.stateValue,
      error: null,
    })
  }

  dispatch(event: EngineSessionEvent): void {
    if (this.disposed) return
    if (event.type === 'state') {
      this.stateValue = event.state
      this.busyValue = event.state !== 'idle'
    } else if (event.type === 'queue') {
      this.queueValue = event.queue
    } else if (event.type === 'controls') {
      this.controlsValue = event.controls
    } else if (event.type === 'interactionRequested') {
      const index = this.interactionsValue.findIndex((item) => item.id === event.interaction.id)
      if (index >= 0) this.interactionsValue[index] = event.interaction
      else this.interactionsValue.push(event.interaction)
    } else if (event.type === 'interactionResolved') {
      this.interactionsValue = this.interactionsValue.filter((item) => item.id !== event.interactionId)
    }
    for (const listener of [...this.listeners]) listener(event)
  }

  private call(method: string, args: readonly unknown[], timeoutMs = 30_000): Promise<unknown> {
    return this.request(arpMethods.sessionCall, { key: this.key, method, args }, timeoutMs)
  }

  private async controlsCall(method: string, args: readonly unknown[]): Promise<Controls> {
    const result = arpSessionControlsResult.parse(await this.call(method, args))
    this.controlsValue = result.controls
    return this.controlsValue
  }

  async submit(input: SubmitInput): Promise<void> {
    await this.call('submit', [input], 0)
  }
  async cancel(): Promise<void> {
    await this.call('cancel', [])
  }
  queue(): QueueSnapshot {
    return this.queueValue
  }
  async withdraw(queueItemId: string): Promise<QueueSnapshot> {
    const result = arpSessionQueueResult.parse(await this.call('withdraw', [queueItemId]))
    this.queueValue = result.queue
    return this.queueValue
  }
  async moveQueued(queueItemId: string, deliverAs: 'steer' | 'followUp'): Promise<void> {
    await this.call('moveQueued', [queueItemId, deliverAs])
  }
  async setQueueModes(modes: Partial<QueueSnapshot['modes']>): Promise<QueueSnapshot> {
    const result = arpSessionQueueResult.parse(await this.call('setQueueModes', [modes]))
    this.queueValue = result.queue
    return this.queueValue
  }
  controls(): Controls {
    return this.controlsValue
  }
  async setModel(model: ModelRef): Promise<void> {
    await this.call('setModel', [model])
  }
  setThinking(level: string): Promise<Controls> {
    return this.controlsCall('setThinking', [level])
  }
  setPosture(posture: Posture): Promise<Controls> {
    return this.controlsCall('setPosture', [posture])
  }
  async setPlanMode(enabled: boolean): Promise<void> {
    await this.call('setPlanMode', [enabled])
  }
  async setGoal(goal: string | null): Promise<void> {
    await this.call('setGoal', [goal])
  }
  async pauseGoal(): Promise<void> {
    await this.call('pauseGoal', [])
  }
  async resumeGoal(): Promise<void> {
    await this.call('resumeGoal', [])
  }
  async rename(title: string): Promise<void> {
    await this.call('rename', [title])
  }
  async commands(): Promise<readonly SlashCommand[]> {
    return (await this.call('commands', [])) as readonly SlashCommand[]
  }
  async runCommand(text: string): Promise<void> {
    await this.call('runCommand', [text], 0)
  }
  interactions(): readonly Interaction[] {
    return this.interactionsValue
  }
  async respond(interactionId: string, answer: InteractionAnswer): Promise<readonly Interaction[]> {
    const result = arpSessionInteractionsResult.parse(await this.call('respond', [interactionId, answer]))
    this.interactionsValue = [...result.interactions]
    return this.interactionsValue
  }
  async page(agentId: string, beforeTurnId: string | null, options?: PageOptions): Promise<TranscriptPage> {
    return (await this.call('page', [agentId, beforeTurnId, options])) as TranscriptPage
  }
  async cancelSubagent(agentId: string): Promise<boolean> {
    return (await this.call('cancelSubagent', [agentId])) as boolean
  }
  async steerSubagent(agentId: string, text: string): Promise<void> {
    await this.call('steerSubagent', [agentId, text])
  }
  async cancelBackgroundTask(taskId: string): Promise<boolean> {
    return (await this.call('cancelBackgroundTask', [taskId])) as boolean
  }
  async askSide(question: string, topicId: string | null): Promise<SideTopic> {
    return (await this.call('askSide', [question, topicId])) as SideTopic
  }
  async cancelSide(topicId: string | null): Promise<boolean> {
    return (await this.call('cancelSide', [topicId])) as boolean
  }
  async sideTopics(): Promise<readonly SideTopic[]> {
    return (await this.call('sideTopics', [])) as readonly SideTopic[]
  }
  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.listeners.clear()
    await this.request(arpMethods.sessionClose, { key: this.key }).catch(this.onError)
  }
}
