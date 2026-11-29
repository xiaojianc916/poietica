import path from 'node:path'
import { LOG_LEVELS, type LogLevel } from '@poietica/foundation'
import { createLogger, dailyJsonlFileSink } from '@poietica/logging'
import { createStdioTransport } from '@poietica/rpc/stdio'
import { dataLayout } from '@poietica/runtime-layout'
import {
  installStdoutGuard,
  type LaunchEnv,
  prepareIsolation,
  runIsolationSelfCheck,
} from '@poietica/runtime-protocol-omp/bootstrap'
import { CORE_VERSION } from './version'

/**
 * Core 可执行文件的 `runtime` 模式：建 omp 引擎，把 ARP Worker 挂在 stdio 上。
 * 与 serve 模式共用同一个 exe；进程边界、隔离变量与 stdout 守卫都在这里先过一遍。
 *
 * 参数：`runtime --data-root <绝对路径> [--log-level <level>]`。
 */
export async function runRuntimeMode(launchEnv: LaunchEnv): Promise<never> {
  const writeFrame = installStdoutGuard()
  const args = process.argv[2] === 'runtime' ? process.argv.slice(3) : process.argv.slice(2)
  const root = flagValue(args, '--data-root')
  if (root === undefined) {
    process.stderr.write('poietica-core runtime: 缺少 --data-root\n')
    process.exit(2)
  }
  const rawLevel = flagValue(args, '--log-level') ?? 'info'
  const level: LogLevel = LOG_LEVELS.includes(rawLevel as LogLevel) ? (rawLevel as LogLevel) : 'info'
  const layout = dataLayout(root)
  prepareIsolation(layout)
  const scrubbed = await launchEnv.scrubInjected()
  /*
   * runtime 写自己的日志文件（前缀带 pid）：RuntimePool 可能同时跑多个 worker，共用一个文件会让行交错。
   * 清理按 `runtime-*` 整族匹配，不留下已退出进程的旧文件。
   */
  const runtimeLog = dailyJsonlFileSink({
    prefix: path.join(layout.logsDir, `runtime-${process.pid}`),
    retentionPattern: /^runtime-.*-\d{4}-\d{2}-\d{2}\.jsonl$/,
  })
  process.on('exit', () => runtimeLog.close())
  const logger = createLogger({
    level,
    sinks: [runtimeLog],
    base: { proc: 'runtime', pid: process.pid, version: CORE_VERSION },
  })
  logger.info('runtime starting', {
    event: 'runtime.starting',
    runtimeVersion: CORE_VERSION,
    dataRoot: layout.root,
  })
  const check = await runIsolationSelfCheck(layout)
  if (!check.ok) {
    logger.error('isolation self-check failed', { event: 'runtime.isolation_violated', violations: check.violations })
    process.exit(3)
  }
  const { createOmpEngine, createOmpRuntimeWorker } = await import('@poietica/runtime-protocol-omp')
  const engine = await createOmpEngine({
    layout,
    logger: logger.child({ module: 'engine' }),
    appVersion: CORE_VERSION,
  })
  logger.info('runtime ready', {
    event: 'runtime.ready',
    engineVersion: engine.info.version,
    status: 'ready',
  })
  let strayCount = 0
  const worker = createOmpRuntimeWorker({
    engine,
    transport: createStdioTransport({
      input: process.stdin,
      writeFrame,
      onStray: (line) => {
        strayCount += 1
        if (strayCount <= 3 || strayCount % 100 === 0) {
          logger.warn('stray stdin', {
            event: 'runtime.stray_stdin',
            bytes: Buffer.byteLength(line),
            count: strayCount,
          })
        }
      },
    }),
    logger,
    info: { runtimeVersion: CORE_VERSION, engineVersion: engine.info.version },
    onShutdown: () => {
      process.stdin.pause()
    },
  })
  const stop = async (): Promise<void> => {
    await worker.dispose()
    await engine.dispose()
    logger.info('runtime stopped', { event: 'runtime.stopped', status: 'stopped' })
    runtimeLog.close()
    process.exit(0)
  }
  process.on('SIGTERM', () => void stop())
  process.on('SIGINT', () => void stop())
  process.stdin.on('end', () => void stop())
  if (scrubbed.length > 0) logger.info('scrubbed injected env', { event: 'runtime.env.scrubbed', keys: scrubbed })
  return new Promise<never>(() => undefined)
}

function flagValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag)
  return index < 0 ? undefined : args[index + 1]
}
