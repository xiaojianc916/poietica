import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { LineSplitter, systemClock, withTimeout } from '@poietica/foundation'
import { createLogger, stderrJsonSink } from '@poietica/logging'
import { PROTOCOL_VERSION } from '@poietica/protocol'
import { jsonValue, RpcPeer } from '@poietica/rpc'
import { createChildProcessTransport } from '@poietica/rpc/stdio'
import { buildCoreLaunch, type DataLayout, dataLayout } from '@poietica/runtime-layout'

const ROOT = path.resolve(import.meta.dir, '../../..')
const DIST = path.join(ROOT, 'apps/core/dist-probe')
const BUN_EXE = path.join(DIST, 'bun.exe')
const CORE_JS = path.join(DIST, 'core.js')

async function main(): Promise<void> {
  console.log('[probe] 1/5 构建探针版…')
  const build = Bun.spawnSync([process.execPath, path.join(ROOT, 'apps/core/scripts/build.ts'), '--probe'], {
    cwd: ROOT,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  if (build.exitCode !== 0) fail(`探针版构建失败（退出码 ${String(build.exitCode)}）`)
  if (!(await Bun.file(CORE_JS).exists())) fail('构建没有产出 core.js')

  const fakeHome = path.join(ROOT, '.probe-home')
  rmSync(fakeHome, { recursive: true, force: true })
  const dataRoot = path.join(fakeHome, 'AppData', 'Roaming', 'Poietica')
  const layout: DataLayout = dataLayout(dataRoot)
  for (const dir of [
    layout.coreDir,
    layout.coreCwd,
    layout.ompAgentDir,
    path.join(layout.nativeHomeDir, 'omp'),
    layout.logsDir,
  ]) {
    mkdirSync(dir, { recursive: true })
    if (!existsSync(dir)) throw new Error(`目录没有建出来：${dir}`)
  }
  console.log(`[probe]     数据根 ${dataRoot}`)
  const stderrLines: string[] = []
  let child: ChildProcess | undefined

  try {
    console.log('[probe] 2/5 启动（假用户目录）…')
    const launch = envForCore(fakeHome, layout)
    const args = ['serve', '--data-root', dataRoot, '--log-level', 'debug', '--strict', '--probe-mock-model']
    child = nodeSpawn(BUN_EXE, [CORE_JS, ...args], {
      cwd: layout.coreCwd,
      env: { ...launch, POIETICA_PROBE_BUILD: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const transport = createChildProcessTransport(child, { onStray: (text) => stderrLines.push(text) })
    let ready: { coreVersion: string; protocolVersion: number; engineVersion: string } | undefined
    const peer = new RpcPeer({
      name: 'probe',
      transport,
      logger: createLogger({ level: 'error', sinks: [stderrJsonSink()] }),
      onNotification: (method, params) => {
        if (method === 'core.ready') ready = jsonValue(params) as typeof ready
      },
    })

    console.log('[probe] 3/5 等待 core.ready（10 秒）…')
    const lines = new LineSplitter((line) => {
      if (line.trim() !== '') stderrLines.push(line)
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => lines.push(chunk))
    const pump = new Promise<void>((resolve) => {
      child?.once('exit', () => {
        lines.flush()
        resolve()
      })
    })

    const deadline = systemClock.now() + 10_000
    while (ready === undefined && systemClock.now() < deadline && child.exitCode === null) {
      await Bun.sleep(50)
    }
    if (ready === undefined) fail('10 秒内没有收到 core.ready')
    if (ready.protocolVersion !== PROTOCOL_VERSION) {
      fail(`协议版本不一致：Core ${ready.protocolVersion}，Host ${PROTOCOL_VERSION}`)
    }
    console.log(`[probe]     core.ready：coreVersion=${ready.coreVersion} engineVersion=${ready.engineVersion}`)

    console.log('[probe] 4/5 检查隔离目录与用户目录…')
    const leaked = listLeaks(fakeHome, dataRoot)
    if (leaked.length > 0) fail(`假用户目录里出现了数据根之外的路径：\n  ${leaked.join('\n  ')}`)
    console.log('[probe]     用户目录干净：除数据根路径链外没有任何文件或目录')

    console.log('[probe] 5/5 优雅退出…')
    await withTimeout(peer.request('core.shutdown', {}, { timeoutMs: 5_000 }), 6_000, () => new Error('shutdown 超时'))
    const exitDeadline = systemClock.now() + 5_000
    while (child.exitCode === null && systemClock.now() < exitDeadline) await Bun.sleep(50)
    child.kill()
    await pump
    if (child.exitCode !== 0) fail(`退出码应为 0，实际是 ${String(child.exitCode)}`)
    peer.dispose()
    console.log('[probe] 全部通过 ✅')
  } finally {
    try {
      child?.kill()
    } catch {}
    rmSync(fakeHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }

  function fail(message: string): never {
    console.error(`[probe] ❌ ${message}`)
    if (stderrLines.length > 0) {
      console.error('[probe] Core stderr 的最后 200 行：')
      for (const line of stderrLines.slice(-200)) console.error(`  ${line}`)
    }
    process.exit(1)
  }
}

function envForCore(fakeHome: string, layout: DataLayout): Record<string, string> {
  const launch = buildCoreLaunch({
    bunExe: BUN_EXE,
    coreEntry: CORE_JS,
    dataRoot: layout.root,
    homeDir: fakeHome,
    logLevel: 'debug',
    strict: true,
    baseEnv: { ...process.env, USERPROFILE: fakeHome, HOME: fakeHome },
  })
  return { ...launch.env }
}

function listLeaks(fakeHome: string, dataRoot: string): string[] {
  const root = path.resolve(fakeHome)
  const data = path.resolve(dataRoot)
  const chain = new Set<string>()
  let current = data
  while (current.startsWith(root)) {
    chain.add(current.toLowerCase())
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  const leaks: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.resolve(dir, entry.name).toLowerCase()
      if (full === data.toLowerCase() || full.startsWith(`${data.toLowerCase()}\\`)) continue
      if (chain.has(full)) {
        if (entry.isDirectory()) walk(path.join(dir, entry.name))
        continue
      }
      leaks.push(path.relative(root, path.join(dir, entry.name)))
    }
  }
  walk(root)
  return leaks
}

await main()
