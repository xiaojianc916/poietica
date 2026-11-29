import type { LogSink } from './logger'
import { redactSecrets } from './redact'

/**
 * 开发版的控制台 sink：`12:34:56.789 INFO  [proc/module/scope] event trace=abcd1234 msg {data}`。
 * 生产环境不使用（打包版的 debug 也不落盘，console 只在开发版接上）。
 * 它的职责就是把日志写到 console，这个文件在 biome.json 里按精确路径豁免 noConsole。
 */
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
