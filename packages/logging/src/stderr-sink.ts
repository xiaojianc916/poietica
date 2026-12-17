import type { LogSink } from './logger'
import { redactSecrets } from './redact'

export function stderrJsonSink(stream: { write(text: string): unknown } = process.stderr): LogSink {
  return {
    write(record) {
      try {
        stream.write(`${JSON.stringify(redactSecrets(record))}\n`)
      } catch {}
    },
  }
}
