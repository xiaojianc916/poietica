import { readFile, rename } from 'node:fs/promises'
import type { Logger } from '@poietica/foundation'
import type { z } from 'zod'
import { writeFileAtomic } from './atomic'

export interface JsonDocument<T> {
  load(): Promise<T>
  current(): T
  save(value: T): Promise<void>
  saveDebounced(value: T): void
  flush(): Promise<void>
}

export function createJsonDocument<S extends z.ZodTypeAny>(o: {
  file: string
  schema: S
  defaults: () => z.infer<S>
  logger: Logger
  debounceMs?: number
}): JsonDocument<z.infer<S>> {
  type T = z.infer<S>
  let value: T | undefined
  let chain: Promise<void> = Promise.resolve()
  let pending: T | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const debounceMs = o.debounceMs ?? 500

  const write = (v: T): Promise<void> => {
    const run = chain.then(() => writeFileAtomic(o.file, `${JSON.stringify(v, null, 2)}\n`))
    chain = run.catch((e: unknown) => {
      o.logger.error('json document write failed', { event: 'fs.json_document.write_failed', file: o.file, error: e })
    })
    return run
  }

  return {
    async load() {
      let text: string
      try {
        text = await readFile(o.file, 'utf8')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
          value = o.defaults()
          return value
        }
        throw e
      }
      const parsed = (() => {
        try {
          return o.schema.safeParse(JSON.parse(text))
        } catch {
          return null
        }
      })()
      if (parsed?.success) {
        value = parsed.data as T
        return value
      }
      const corrupt = `${o.file}.corrupt-${Date.now()}`
      await rename(o.file, corrupt).catch(() => undefined)
      o.logger.warn('json document invalid, using defaults', {
        event: 'fs.json_document.corrupt',
        file: o.file,
        movedTo: corrupt,
      })
      value = o.defaults()
      return value
    },
    current() {
      if (value === undefined) throw new Error(`JsonDocument 未加载：${o.file}`)
      return value
    },
    save(v) {
      const prev = value
      value = v
      pending = undefined
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      return write(v).catch((e: unknown) => {
        if (value === v) value = prev
        throw e
      })
    },
    saveDebounced(v) {
      value = v
      pending = v
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        const p = pending
        pending = undefined
        if (p !== undefined) void write(p).catch(() => undefined)
      }, debounceMs)
    },
    async flush() {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      const p = pending
      pending = undefined
      if (p !== undefined) await write(p).catch(() => undefined)
      await chain
    },
  }
}
