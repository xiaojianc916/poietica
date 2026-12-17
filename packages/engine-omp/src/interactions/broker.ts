import { AppError, createId, Emitter, type Event, SystemErrorCode } from '@poietica/foundation'
import { EngineErrorCode, type Interaction, type InteractionAnswer } from '@poietica/runtime-protocol'

export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

export type InteractionDraft = DistributiveOmit<Interaction, 'id' | 'createdAt' | 'timeoutAt'>

export interface InteractionChange {
  readonly type: 'requested' | 'resolved'
  readonly resolved: boolean
  readonly interaction: Interaction
  readonly id: string
  readonly answer?: InteractionAnswer
}

export interface AskOptions {
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

type ToUpstream<T> = (answer: InteractionAnswer) => T

export const DISMISS: InteractionAnswer = Object.freeze({ kind: 'dismiss' })

export class InteractionBroker {
  private readonly waiting = new Map<string, Waiting>()
  private readonly changes: Emitter<InteractionChange>

  readonly onChange: Event<InteractionChange>

  constructor(
    private readonly now: () => number,
    onListenerError?: (error: unknown) => void,
  ) {
    this.changes = new Emitter<InteractionChange>(onListenerError === undefined ? {} : { onListenerError })
    this.onChange = this.changes.event
  }

  ask(draft: InteractionDraft, options?: AskOptions): Promise<InteractionAnswer>
  ask<T>(draft: InteractionDraft, toUpstream: ToUpstream<T>, options?: AskOptions): Promise<T>
  ask<T = InteractionAnswer>(
    draft: InteractionDraft,
    toUpstreamOrOptions?: ToUpstream<T> | AskOptions,
    options?: AskOptions,
  ): Promise<T | InteractionAnswer> {
    const toUpstream = typeof toUpstreamOrOptions === 'function' ? toUpstreamOrOptions : undefined
    const opts = toUpstream === undefined ? (toUpstreamOrOptions as AskOptions | undefined) : options
    const id = createId()
    const at = this.now()
    const interaction: Interaction = {
      ...draft,
      id,
      createdAt: at,
      timeoutAt: opts?.timeoutMs === undefined ? null : at + opts.timeoutMs,
    }

    return new Promise<T | InteractionAnswer>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined

      const settle = (answer: InteractionAnswer): void => {
        if (!this.waiting.delete(id)) return
        if (timer !== undefined) clearTimeout(timer)
        opts?.signal?.removeEventListener('abort', onAbort)
        this.changes.fire({ type: 'resolved', resolved: true, id, interaction, answer })
        try {
          resolve(toUpstream === undefined ? answer : toUpstream(answer))
        } catch (error) {
          reject(error)
        }
      }

      const onAbort = (): void => {
        settle(DISMISS)
      }

      if (opts?.signal?.aborted === true) {
        try {
          resolve(toUpstream === undefined ? DISMISS : toUpstream(DISMISS))
        } catch (error) {
          reject(error)
        }
        return
      }

      this.waiting.set(id, { interaction, settle })

      if (opts?.timeoutMs !== undefined) {
        timer = setTimeout(() => settle(DISMISS), opts.timeoutMs)
      }
      opts?.signal?.addEventListener('abort', onAbort, { once: true })

      this.changes.fire({ type: 'requested', resolved: false, id, interaction })
    })
  }

  answer(interactionId: string, answer: InteractionAnswer): void {
    const waiting = this.waiting.get(interactionId)
    if (waiting === undefined) {
      throw new AppError(EngineErrorCode.interactionExpired, '该请求已失效', { interactionId })
    }
    if (answer.kind !== 'dismiss' && answer.kind !== waiting.interaction.kind) {
      throw new AppError(SystemErrorCode.invalidParams, '答复类型与请求不匹配', {
        interactionId,
        requested: waiting.interaction.kind,
        answered: answer.kind,
      })
    }
    waiting.settle(answer)
  }

  cancelAll(): number {
    const entries = [...this.waiting.values()]
    for (const waiting of entries) waiting.settle(DISMISS)
    return entries.length
  }

  pending(): readonly Interaction[] {
    return [...this.waiting.values()].map((entry) => entry.interaction)
  }

  pendingCount(): number {
    return this.waiting.size
  }

  dispose(): void {
    this.cancelAll()
    this.changes.dispose()
  }
}

interface Waiting {
  readonly interaction: Interaction
  readonly settle: (answer: InteractionAnswer) => void
}
