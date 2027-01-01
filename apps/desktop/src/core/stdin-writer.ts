import { stdinSlices } from '../host/stdin-slices'

export interface SliceWritable {
  write(slice: string): void
}

const WRITE_RETRY_LIMIT = 200
const WRITE_RETRY_DELAY_MS = 10

export class StdinWriter {
  readonly #retryLimit: number
  readonly #retryDelayMs: number
  #target: SliceWritable | undefined
  #queue: Promise<void> = Promise.resolve()
  #failure: Error | null = null

  constructor(options: { readonly retryLimit?: number; readonly retryDelayMs?: number } = {}) {
    this.#retryLimit = options.retryLimit ?? WRITE_RETRY_LIMIT
    this.#retryDelayMs = options.retryDelayMs ?? WRITE_RETRY_DELAY_MS
  }

  setTarget(target: SliceWritable | undefined): void {
    this.#target = target
    this.#failure = null
  }

  write(text: string): Promise<void> {
    const target = this.#target
    if (target === undefined) return Promise.reject(new Error('core is not running'))
    const run = (): Promise<void> => this.#run(target, text)
    const next = this.#queue.then(run, run)
    this.#queue = next.catch(() => undefined)
    return next
  }

  async #run(target: SliceWritable, text: string): Promise<void> {
    if (this.#failure !== null) throw this.#failure
    if (this.#target !== target) throw new Error('core is not running')
    try {
      await this.#writeFrame(target, text)
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error))
      if (this.#target === target) this.#failure = failure
      throw failure
    }
  }

  async #writeFrame(target: SliceWritable, text: string): Promise<void> {
    const slices = stdinSlices(text)
    for (const [index, slice] of slices.entries()) {
      if (this.#target !== target) throw new Error('core is not running')
      await this.#writeSlice(target, slice)
      if (index < slices.length - 1) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }

  async #writeSlice(target: SliceWritable, slice: string): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        target.write(slice)
        return
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (attempt >= this.#retryLimit || !/queue/i.test(message)) throw error
        await new Promise<void>((resolve) => setTimeout(resolve, this.#retryDelayMs))
      }
    }
  }
}
