import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { invalidate } from '@oh-my-pi/pi-coding-agent/capability/fs'
import { noopLogger } from '@poietica/foundation'
import type { AgentEngine, EngineSession } from '@poietica/runtime/contract'
import type { DataLayout } from '@poietica/runtime/layout'
import { createOmpEngineForTest, type MockEngineHandle } from '../testing'
import { testLayout } from './omp-home'

/*
 * omp 知识 #22：MCP 服务器归工作区，引擎持有、会话借用。
 *
 * 这里用真的 stdio 子进程（bun 跑一个最小 MCP 服务器，每次启动把 pid 记进日志）钉住生命周期：
 * 同一个 cwd 的会话共用一组进程；最后一个会话关掉后宽限期内复用、到期退出；配置变了换一份新的；
 * 引擎关闭时一个不留。改动之前，每开一次会话就把全部服务器重新拉起一遍（切 10 次对话 = 30 次拉起）。
 */

const SERVER = `
const fs = require('node:fs')
const [log, name] = process.argv.slice(2)
fs.appendFileSync(log, name + ' ' + process.pid + '\\n')
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  let at
  while ((at = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, at)
    buf = buf.slice(at + 1)
    if (!line.trim()) continue
    const msg = JSON.parse(line)
    if (msg.id === undefined) continue
    let result = {}
    /* omp 19 起 era 探测先问 server/discover：答 supportedVersions + capabilities 判 modern（进程跨会话共享）。
     * 只答 initialize 的旧服务器被判 legacy —— 会话绑进程，每个 manager 一份，「每台只拉起一次」就不成立了。 */
    if (msg.method === 'server/discover') {
      result = { supportedVersions: ['2026-07-28'], capabilities: { tools: { listChanged: true } } }
    } else if (msg.method === 'initialize') {
      result = { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name, version: '1' } }
    } else if (msg.method === 'tools/list') {
      result = { tools: [{ name: 'ping', description: 'ping', inputSchema: { type: 'object', properties: {} } }] }
    } else if (msg.method === 'tools/call') {
      result = { content: [{ type: 'text', text: 'pong:' + name }] }
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n')
  }
})
process.stdin.on('end', () => process.exit(0))
setInterval(() => {}, 1 << 30)
`

const configFile = path.join(testLayout.ompAgentDir, 'mcp.json')
let dir = ''
let script = ''
let log = ''
let engines: AgentEngine[] = []

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'poietica-mcp-ws-'))
  script = path.join(dir, 'server.cjs')
  fs.writeFileSync(script, SERVER)
})

afterEach(async () => {
  for (const engine of engines) await engine.dispose()
  engines = []
  fs.rmSync(configFile, { force: true })
  invalidate(configFile)
})

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

function serverConfig(name: string): Record<string, unknown> {
  return { type: 'stdio', command: process.execPath, args: [script, log, name] }
}

function seed(names: readonly string[]): void {
  log = path.join(dir, `spawns-${String(Date.now())}-${String(Math.random()).slice(2)}.log`)
  fs.mkdirSync(testLayout.ompAgentDir, { recursive: true })
  fs.writeFileSync(
    configFile,
    JSON.stringify({ mcpServers: Object.fromEntries(names.map((n) => [n, serverConfig(n)])) }),
  )
  invalidate(configFile)
}

function pids(name: string): number[] {
  if (!fs.existsSync(log)) return []
  return fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line.startsWith(`${name} `))
    .map((line) => Number(line.split(' ')[1]))
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function alive(name: string): number[] {
  return pids(name).filter(isAlive)
}

async function until(what: string, check: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`等不到：${what}`)
    await Bun.sleep(20)
  }
}

async function engineWith(graceMs: number): Promise<MockEngineHandle> {
  const handle = await createOmpEngineForTest({
    layout: testLayout as DataLayout,
    logger: noopLogger,
    relayPort: 0,
    mcpIdleGraceMs: graceMs,
  })
  handle.engine.freezeTools()
  engines.push(handle.engine)
  return handle
}

function open(engine: AgentEngine, key: string, cwd = testLayout.coreCwd): Promise<EngineSession> {
  return engine.openSession({ key, cwd, sessionFile: null, posture: 'full-access', model: null, thinking: null })
}

async function connected(engine: AgentEngine, names: readonly string[]): Promise<boolean> {
  const rows = await engine.mcp.status()
  return names.every((name) => rows.some((row) => row.name === name && row.state === 'connected'))
}

describe('MCP 归工作区', () => {
  test('同一个 cwd 的两个会话共用一组服务器：每台只拉起一次', async () => {
    seed(['a', 'b'])
    const { engine } = await engineWith(60_000)
    const first = await open(engine, 'k1')
    const second = await open(engine, 'k2')
    await until('a、b 都连上', () => connected(engine, ['a', 'b']))
    expect(alive('a')).toHaveLength(1)
    expect(alive('b')).toHaveLength(1)
    await first.dispose()
    await second.dispose()
    expect(alive('a')).toHaveLength(1)
  }, 30_000)

  test('最后一个会话关掉后：宽限期内再开不重启，到期进程退出、状态清空', async () => {
    seed(['a'])
    const { engine } = await engineWith(500)
    const first = await open(engine, 'k1')
    await until('a 连上', () => connected(engine, ['a']))
    await first.dispose()
    expect(alive('a')).toHaveLength(1)
    expect(await connected(engine, ['a'])).toBe(true)
    const second = await open(engine, 'k2')
    const before = alive('a')
    await second.dispose()
    expect(alive('a')).toEqual(before)
    await until('宽限到期后 a 退出', () => alive('a').length === 0)
    await until('状态清空', async () => (await engine.mcp.status()).length === 0)
  }, 30_000)

  test('引擎关闭：宽限期里的服务器一并退出', async () => {
    seed(['a', 'b'])
    const { engine } = await engineWith(60_000)
    const session = await open(engine, 'k1')
    await until('a、b 都连上', () => connected(engine, ['a', 'b']))
    await session.dispose()
    expect(alive('a')).toHaveLength(1)
    await engine.dispose()
    engines = []
    await until('全部退出', () => alive('a').length === 0 && alive('b').length === 0)
  }, 30_000)
})
