import type { Interaction } from '@poietica/runtime-protocol'

export class AskCallTracker {
  private readonly calls: string[] = []
  private readonly waiting: Interaction[] = []
  private readonly bound = new Map<string, string>()

  started(toolCallId: string): Interaction | null {
    const asked = this.waiting.shift()
    if (asked === undefined) {
      this.calls.push(toolCallId)
      return null
    }
    this.bound.set(asked.id, toolCallId)
    return asked
  }

  ended(toolCallId: string): void {
    const at = this.calls.indexOf(toolCallId)
    if (at >= 0) this.calls.splice(at, 1)
  }

  requested(interaction: Interaction): string | undefined {
    if (interaction.kind !== 'question') return undefined
    const call = this.calls.shift()
    if (call === undefined) {
      this.waiting.push(interaction)
      return undefined
    }
    this.bound.set(interaction.id, call)
    return call
  }

  resolved(interactionId: string): string | undefined {
    const at = this.waiting.findIndex((entry) => entry.id === interactionId)
    if (at >= 0) this.waiting.splice(at, 1)
    const call = this.bound.get(interactionId)
    this.bound.delete(interactionId)
    return call
  }
}
