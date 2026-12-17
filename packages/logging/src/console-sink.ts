import type { LogSink } from './logger'
import { redactSecrets } from './redact'

/* 开发版的控制台 sink，生产环境不使用；biome.json 按精确路径豁免 noConsole。 */
export function consoleSink(): LogSink {
  return {
    write(record) {
      const { ts, level, msg, proc, module, scope, event, traceId, ...rest } = redactSecrets(record) as Record<
        string,
        unknown
      >
      const time = new Date(typeof ts === 'number' ? ts : Date.now()).toISOString().slice(11, 23)
      const tag = [proc, module, scope].filter((x) => typeof x === 'string').join('/')
      const evt = typeof event === 'string' ? ` ${event}` : ''
      const trace = typeof traceId === 'string' ? ` trace=${traceId.slice(0, 8)}` : ''
      const head = `${time} ${String(level).toUpperCase().padEnd(5)} [${tag}]${evt}${trace} ${String(msg)}`
      const tail = Object.keys(rest).length > 0 ? rest : ''
      if (level === 'error') console.error(head, tail)
      else if (level === 'warn') console.warn(head, tail)
      else console.log(head, tail)
    },
  }
}
