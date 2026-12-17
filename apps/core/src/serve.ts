import { existsSync } from 'node:fs'
import path from 'node:path'
import { createCoreKernel } from '@poietica/core-kernel'
import type { PolicyPreset } from '@poietica/feature-policy/contract'
import { PolicyServiceToken } from '@poietica/feature-policy/core-api'
import { SettingsServiceToken } from '@poietica/feature-settings/core-api'
import { systemClock } from '@poietica/foundation'
import { createLogger, dailyJsonlFileSink } from '@poietica/logging'
import { appContract, PROTOCOL_VERSION } from '@poietica/protocol'
import { createStdioTransport } from '@poietica/rpc/stdio'
import { CORE_EXIT_CODES, dataLayout, parseCoreArgs } from '@poietica/runtime-layout'
import {
  installStdoutGuard,
  prepareIsolation,
  runIsolationSelfCheck,
} from '@poietica/runtime-protocol-omp/bootstrap/core'
import { type SandboxLevel, type SandboxOptions, sandboxSelfCheck } from '@poietica/sandbox-win'
import { coreModules, featureDescriptors, retiredCoreModules } from './modules'
import { CORE_VERSION } from './version'

export async function serve(): Promise<void> {
  const writeFrame = installStdoutGuard()
  let args: ReturnType<typeof parseCoreArgs>
  try {
    args = parseCoreArgs(process.argv)
  } catch (e) {
    process.stderr.write(`poietica-core: ${e instanceof Error ? e.message : String(e)}\n`)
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
  const check = await runIsolationSelfCheck(layout)
  if (!check.ok) {
    logger.error('isolation self-check failed', { event: 'core.isolation_violated', violations: check.violations })
    process.exit(CORE_EXIT_CODES.isolationViolated)
  }
  const engine = await createRealEngine(layout, logger, args.logLevel)
  let strayCount = 0
  const kernel = createCoreKernel({
    modules: coreModules,
    moduleDescriptors: Object.values(featureDescriptors),
    retiredModules: retiredCoreModules,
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
          })
        }
      },
    }),
    appContract,
    protocolVersion: PROTOCOL_VERSION,
    coreVersion: CORE_VERSION,
    engineVersion: engine.info.version,
    strict: args.strict,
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
    engine.setPolicyGrant?.((grant) => {
      policy.grant(grant)
    })
  }
  await Bun.write(path.join(layout.coreDir, 'core.pid'), String(process.pid))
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
  setPolicyGrant?(grant: (input: { sessionKey: string; toolName: string }) => Promise<void> | void): void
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

async function resolveSandbox(logger: Parameters<typeof createCoreKernel>[0]['logger']): Promise<SandboxOptions> {
  const requested: SandboxLevel = process.env.POIETICA_SANDBOX === 'off' ? 'off' : 'job'
  if (requested === 'off') return { level: 'off' }
  const check = await sandboxSelfCheck(requested)
  if (check.ok) return { level: requested }
  logger.error('sandbox self-check failed; falling back to off', {
    event: 'sandbox.unavailable',
    level: requested,
    reason: check.reason,
  })
  return { level: 'off' }
}

async function createRealEngine(
  layout: Parameters<typeof createCoreKernel>[0]['layout'],
  logger: Parameters<typeof createCoreKernel>[0]['logger'],
  logLevel: 'debug' | 'info' | 'warn' | 'error',
) {
  if (process.env.POIETICA_RUNTIME_ARP !== '0') {
    const { ArpEngine } = await import('@poietica/runtime-manager')
    const sandbox = await resolveSandbox(logger)
    const bun = path.basename(process.execPath).toLowerCase().startsWith('bun')
    const runtimeExe = path.join(path.dirname(process.execPath), ['poietica-runtime', 'exe'].join('.'))
    const standalone = !bun && existsSync(runtimeExe)
    logger.info('connecting runtime worker', { event: 'core.engine.connecting', standalone, sandbox: sandbox.level })
    return ArpEngine.connect({
      launch: {
        command: standalone ? runtimeExe : process.execPath,
        args: standalone
          ? ['--data-root', layout.root, '--log-level', logLevel]
          : bun
            ? [process.argv[1]!, 'runtime', '--data-root', layout.root, '--log-level', logLevel]
            : ['runtime', '--data-root', layout.root, '--log-level', logLevel],
      },
      logger: logger.child({ module: 'runtime' }),
      sandbox,
    })
  }
  throw new Error('POIETICA_RUNTIME_ARP=0 已移除：Core 必须连接独立的 runtime 可执行文件')
}
