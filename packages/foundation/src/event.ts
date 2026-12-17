import { type Disposable, toDisposable } from './disposable'
import { lastResort } from './last-resort'

export type Event<T> = (listener: (value: T) => void) => Disposable

export interface EmitterOptions {
  readonly onListenerError?: (error: unknown) => void
}

export class Emitter<T> implements Disposable {
  private listeners: Set<(value: T) => void> | undefined = new Set()

  constructor(private readonly options: EmitterOptions = {}) {}

  readonly event: Event<T> = (listener) => {
    const set = this.listeners
    if (set === undefined) return toDisposable(() => {})
    const entry = (value: T): void => listener(value)
    set.add(entry)
    return toDisposable(() => {
      set.delete(entry)
    })
  }

  get hasListeners(): boolean {
    return (this.listeners?.size ?? 0) > 0
  }

  fire(value: T): void {
    const set = this.listeners
    if (set === undefined) return
    for (const listener of [...set]) {
      try {
        listener(value)
      } catch (e) {
        try {
          if (this.options.onListenerError === undefined) lastResort('[Emitter] listener threw', e)
          else this.options.onListenerError(e)
        } catch {
          lastResort('[Emitter] listener error handler threw', e)
        }
      }
    }
  }

  dispose(): void {
    this.listeners?.clear()
    this.listeners = undefined
  }
}
