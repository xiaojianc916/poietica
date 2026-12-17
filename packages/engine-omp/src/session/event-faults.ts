import type { Logger } from '@poietica/foundation'

export class EventFaults {
  readonly #reported = new Set<string>()
  #suppressed = 0

  constructor(
    private readonly logger: Logger,
    private readonly turnOrdinal: () => number,
  ) {}

  report(eventType: string, error: unknown, detail: Record<string, unknown> = {}): void {
    if (this.#reported.has(eventType)) {
      this.#suppressed += 1
      return
    }
    this.#reported.add(eventType)
    this.logger.warn('omp event projection failed', {
      event: 'engine.event_projection.failed',
      ompEvent: eventType,
      turn: this.turnOrdinal(),
      ...detail,
      error: describeError(error),
    })
  }

  settle(): void {
    if (this.#suppressed > 0) {
      this.logger.warn('omp event projection failures suppressed', {
        event: 'engine.event_projection.suppressed',
        turn: this.turnOrdinal(),
        count: this.#suppressed,
      })
    }
    this.#reported.clear()
    this.#suppressed = 0
  }
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.message
  try {
    return String(error)
  } catch {
    return 'unprintable error'
  }
}
