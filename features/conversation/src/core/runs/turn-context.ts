import { type Disposable, invariant, type Logger, toDisposable } from '@poietica/foundation'
import type { TurnContextBlock } from '@poietica/runtime/contract'
import type { CollectedContext, TurnContextPart, TurnContextProvider, TurnContextRegistry } from '../../services/runs'

export const TURN_CONTEXT_MAX = 16_384

const NOTHING: CollectedContext = { blocks: [], delivered: () => undefined, undelivered: () => undefined }

export class TurnContextHub implements TurnContextRegistry {
  private readonly providers = new Map<string, TurnContextProvider>()

  constructor(private readonly logger: Logger) {}

  register(provider: TurnContextProvider): Disposable {
    invariant(!this.providers.has(provider.id), `轮次上下文提供方重复登记：${provider.id}`)
    this.providers.set(provider.id, provider)
    return toDisposable(() => {
      if (this.providers.get(provider.id) === provider) this.providers.delete(provider.id)
    })
  }

  collect(threadId: string): CollectedContext {
    if (this.providers.size === 0) return NOTHING
    const blocks: TurnContextBlock[] = []
    const parts: TurnContextPart[] = []
    for (const id of [...this.providers.keys()].sort()) {
      const part = this.ask(id, threadId)
      if (part === null) continue
      blocks.push({ source: id, text: part.text })
      parts.push(part)
    }
    if (blocks.length === 0) return NOTHING
    return {
      blocks,
      delivered: () => {
        for (const part of parts) this.safely(() => part.delivered(), 'turn context ack failed')
      },
      undelivered: () => {
        for (const part of parts) this.safely(() => part.undelivered?.(), 'turn context rollback failed')
      },
    }
  }

  private ask(id: string, threadId: string): TurnContextPart | null {
    const provider = this.providers.get(id)
    if (provider === undefined) return null
    let part: ReturnType<TurnContextProvider['collect']> = null
    this.safely(() => {
      part = provider.collect(threadId)
    }, `turn context provider failed: ${id}`)
    const found = part as ReturnType<TurnContextProvider['collect']>
    if (found === null || found.text.trim() === '') return null
    if (found.text.length > TURN_CONTEXT_MAX) {
      this.logger.warn('turn context too large, skipped', { provider: id, size: found.text.length })
      return null
    }
    return found
  }

  private safely(work: () => void, message: string): void {
    try {
      work()
    } catch (error) {
      this.logger.warn(message, { error: String(error) })
    }
  }
}
