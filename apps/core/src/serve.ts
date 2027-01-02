import path from 'node:path'
import type { PolicyPreset } from '@poietica/agent/contract'
import { PROTOCOL_VERSION } from '@poietica/api/version'
import type { CoreContainment } from '@poietica/core-kernel'
import { type Logger, systemClock } from '@poietica/foundation'
import { createLogger, dailyJsonlFileSink } from '@poietica/logging'
import { type SandboxLevel, type SandboxOptions, sandboxSelfCheck } from '@poietica/process/windows-job'
import { createStdioTransport } from '@poietica/rpc/stdio'
import { CORE_EXIT_CODES, type DataLayout, dataLayout, parseCoreArgs } from '@poietica/runtime/layout'
import {
  installStdoutGuard,
  prepareIsolation,
  runIsolationSelfCheck,
} from '@poietica/runtime-protocol-omp/bootstrap/core'
import { claimCoreInstance } from './core-instance'
import { CORE_VERSION } from './version'

export async function serve(): Promise<void> {
  const writeFrame = installStdoutGuard()
  let args: ReturnType<typeof parseCoreArgs>
  try {
    args = parseCoreArgs(process.argv)
  } catch (e) {
    process.stderr.write(`poietica-core: ${Error.isError(e) ? e.message : String(e)}\n`)
    process.exit(CORE_EXIT_CODES.badArguments)
  }
  const layout = dataLayout(args.dataRoot)
  prepareIsolation(layout)
  let logLevel = args.logLevel
  const coreLog = dailyJsonlFileSink({ prefix: layout.coreLogPrefix })
  process.on('exit', () => coreLog.close())
  const logger = createLogger({
    level: () => logLevel,
    sinks: [coreLog],
    base: { proc: 'core', pid: process.pid, version: CORE_VERSION },
  })
  logger.info('core starting', {
    event: 'core.starting',
    coreVersion: CORE_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    dataRoot: layout.root,
    strict: args.strict,
  })
  const { retiredPid } = await claimCoreInstance(layout.coreDir)
  if (retiredPid !== null) {
    logger.warn('retired previous core process tree', { event: 'core.previous_retired', pid: retiredPid })
  }
  const check = await runIsolationSelfCheck(layout)
  if (!check.ok) {
    logger.error('isolation self-check failed', { event: 'core.isolation_violated', violations: check.violations })
    process.exit(CORE_EXIT_CODES.isolationViolated)
  }
  const sandbox = await resolveSandbox(logger)
  const enginePromise = createRealEngine(layout, logger, args.logLevel, sandbox.options)
  void enginePromise.catch(() => undefined)
  const [{ createCoreKernel }, { appContract }, { PolicyServiceToken }, { SettingsServiceToken }, { coreModules }] =
    await Promise.all([
      import('@poietica/core-kernel'),
      import('@poietica/api'),
      import('@poietica/agent/services'),
      import('@poietica/system/services'),
      import('./composition/modules'),
    ])
  const engine = await enginePromise
  let strayCount = 0
  const kernel = createCoreKernel({
    modules: coreModules,
    engine,
    layout,
    logger,
    clock: systemClock,
    databaseFile: layout.dbFile,
    transport: createStdioTransport({
      input: process.stdin,
      writeFrame,
      onStray: (line) => {
        strayCount += 1
        if (strayCount <= 3 || strayCount % 100 === 0) {
          logger.warn('stray stdin', {
            event: 'core.stray_stdin',
            bytes: Buffer.byteLength(line),
            count: strayCount,
            text: line.slice(0, 200),
          })
        }
      },
    }),
    appContract,
    protocolVersion: PROTOCOL_VERSION,
    coreVersion: CORE_VERSION,
    engineVersion: engine.info.version,
    strict: args.strict,
    containment: sandbox.containment,
    runtime: {
      setLogLevel: (level) => {
        logLevel = level
      },
    },
  })
  kernel.onExit((code) => process.exit(code))
  await kernel.start()
  if (hasToolPolicy(engine)) {
    const policy = kernel.services.get(PolicyServiceToken)
    const settings = kernel.services.get(SettingsServiceToken)
    engine.setToolPolicy((tool) => {
      const preset = (tool.preset ?? settings.get('policy.preset').value) as PolicyPreset
      const decision =
        tool.approval === undefined
          ? policy.check({
              sessionKey: tool.sessionKey,
              preset,
              toolName: tool.name,
              context: policyContextOf(tool.input ?? {}, tool.cwd),
            })
          : policy.check({
              sessionKey: tool.sessionKey,
              preset,
              toolName: tool.name,
              context: { workspaceRoot: tool.cwd },
              classification: classificationOfApproval(tool.approval),
            })
      return {
        action: decision.action,
        rule: decision.rule,
        reason: decision.reason,
        risk: decision.classification.risk,
        category: decision.classification.category,
        checkpoint: decision.classification.checkpoint,
      }
    })
  }
}

interface PolicyToolContext {
  readonly name: string
  readonly approval?: 'read' | 'write' | 'exec'
  readonly cwd: string
  readonly sessionKey: string
  readonly preset?: 'ask' | 'auto-edit' | 'full-access'
  readonly input?: Record<string, unknown>
}

interface PolicyInstallable {
  setToolPolicy(policy: (tool: PolicyToolContext) => unknown): void
}

function classificationOfApproval(approval: 'read' | 'write' | 'exec') {
  if (approval === 'read') return { category: 'file.read' as const, risk: 'low' as const, checkpoint: false }
  if (approval === 'write') return { category: 'file.write' as const, risk: 'medium' as const, checkpoint: true }
  return { category: 'exec' as const, risk: 'high' as const, checkpoint: true }
}

function hasToolPolicy(engine: object): engine is PolicyInstallable {
  return 'setToolPolicy' in engine && typeof engine.setToolPolicy === 'function'
}

function policyContextOf(
  input: Record<string, unknown>,
  cwd: string,
): { workspaceRoot: string; command?: string; paths?: string[]; url?: string } {
  const command = typeof input.command === 'string' ? input.command : undefined
  const paths = new Set<string>()
  const add = (value: unknown): void => {
    if (typeof value !== 'string' || value === '') return
    paths.add(path.isAbsolute(value) ? value : path.resolve(cwd, value))
  }
  add(input.path)
  add(input.filePath)
  add(input.file_path)
  if (Array.isArray(input.paths)) for (const value of input.paths) add(value)
  if (typeof input.patch === 'string') {
    for (const line of input.patch.split(/\r?\n/)) {
      const match = /^\*\*\* (?:Update|Add|Delete) File: (.+)$/.exec(line)
      if (match?.[1] !== undefined) add(match[1])
    }
  }
  const url = urlOf(input)
  return {
    workspaceRoot: cwd,
    ...(command === undefined ? {} : { command }),
    ...(paths.size === 0 ? {} : { paths: [...paths] }),
    ...(url === undefined ? {} : { url }),
  }
}

function urlOf(input: Record<string, unknown>): string | undefined {
  for (const key of ['url', 'target', 'href', 'endpoint']) {
    const value = input[key]
    if (typeof value === 'string' && /^https?:\/\//i.test(value)) return value
  }
  return undefined
}

async function resolveSandbox(
  logger: Logger,
): Promise<{ readonly options: SandboxOptions; readonly containment: CoreContainment }> {
  const requested: SandboxLevel = process.env.POIETICA_SANDBOX === 'off' ? 'off' : 'job'
  if (requested === 'off') {
    return { options: { level: 'off' }, containment: { level: 'off', reason: null } }
  }
  const check = await sandboxSelfCheck(requested)
  if (check.ok) return { options: { level: requested }, containment: { level: requested, reason: null } }
  logger.error('sandbox self-check failed; falling back to off', {
    event: 'sandbox.unavailable',
    level: requested,
    reason: check.reason,
  })
  return { options: { level: 'off' }, containment: { level: 'off', reason: check.reason ?? '自检未通过' } }
}

async function createRealEngine(
  layout: DataLayout,
  logger: Logger,
  logLevel: 'debug' | 'info' | 'warn' | 'error',
  sandbox: SandboxOptions,
) {
  if (process.env.POIETICA_RUNTIME_ARP !== '0') {
    const { ArpEngine } = await import('@poietica/runtime/manager')
    logger.info('connecting runtime worker', {
      event: 'core.engine.connecting',
      sandbox: sandbox.level,
    })
    return ArpEngine.connect({
      launch: {
        command: process.execPath,
        args: ['runtime', '--data-root', layout.root, '--log-level', logLevel],
      },
      logger: logger.child({ module: 'runtime' }),
      sandbox,
    })
  }
  throw new Error('POIETICA_RUNTIME_ARP=0 已移除：Core 必须连接独立的 runtime 进程')
}
