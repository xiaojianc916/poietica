import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { createTestLogger } from '@poietica/testing/core'
import { HostPluginWorkerClient, type HostPluginWorkerStatus } from '../worker-client'

const HERE = import.meta.dir
const WORKER_CLI = path.join(HERE, '..', '..', '..', 'worker', 'cli.ts')
const FIXTURES = path.join(HERE, 'fixtures')

function launchOf(pluginId: string, apiVersion: number, entry: string): readonly string[] {
  return [
    process.execPath,
    'run',
    WORKER_CLI,
    '--plugin-id',
    pluginId,
    '--api-version',
    String(apiVersion),
    '--entry',
    path.join(FIXTURES, entry),
  ]
}

function clientOf(input: {
  readonly pluginId?: string
  readonly apiVersion?: number
  readonly workerApiVersion?: number
  readonly entry: string
  readonly readyTimeoutMs?: number
  readonly states?: HostPluginWorkerStatus[]
  readonly logs?: string[]
  readonly progress?: string[]
}): HostPluginWorkerClient {
  const pluginId = input.pluginId ?? 'com.acme.sync'
  const apiVersion = input.apiVersion ?? 1
  return new HostPluginWorkerClient({
    pluginId,
    apiVersion,
    entryPath: path.join(FIXTURES, input.entry),
    dataDir: FIXTURES,
    launch: launchOf(pluginId, input.workerApiVersion ?? apiVersion, input.entry),
    logger: createTestLogger(),
    readyTimeoutMs: input.readyTimeoutMs ?? 5_000,
    onState: (status) => input.states?.push(status),
    onLog: (record) => input.logs?.push(`${record.level}:${record.message}`),
    onToolProgress: (record) => input.progress?.push(record.message),
  })
}

async function runToFailure(client: HostPluginWorkerClient): Promise<AppError> {
  const error = await client.start().catch((e: unknown) => e)
  expect(error).toBeInstanceOf(AppError)
  return error as AppError
}

describe('Host 插件 Worker 握手', () => {
  test('hello → init → ready 后进入 active，插件日志经通道回传', async () => {
    const states: HostPluginWorkerStatus[] = []
    const logs: string[] = []
    const client = clientOf({ entry: 'plugin-ok.ts', states, logs })
    await client.start()

    expect(client.status).toMatchObject({ state: 'active', error: null, tools: ['sync_project'] })
    expect(states.map((status) => status.state)).toEqual(['starting', 'active'])
    expect(logs).toContain('info:activating')

    await client.stop('测试结束')
    expect(client.status.state).toBe('stopped')
  })

  test('activate 抛错：报加载失败并带上插件给的原因', async () => {
    const client = clientOf({ entry: 'plugin-throws.ts' })
    const error = await runToFailure(client)
    expect(error.code).toBe('extensions.host_plugin_load_failed')
    expect(error.message).toContain('激活失败')
    expect(client.status.state).toBe('failed')
  })

  test('激活不返回：就绪超时并终止进程', async () => {
    const client = clientOf({ entry: 'plugin-hangs.ts', readyTimeoutMs: 800 })
    const error = await runToFailure(client)
    expect(error.code).toBe('extensions.host_plugin_timeout')
    expect(client.status.state).toBe('failed')
  })

  test('Worker 报告的 API 版本与清单不一致：不进入 active', async () => {
    const client = clientOf({ entry: 'plugin-ok.ts', apiVersion: 2, workerApiVersion: 1 })
    const error = await runToFailure(client)
    expect(error.code).toBe('extensions.host_plugin_incompatible_api')
    expect(client.status.state).toBe('failed')
  })

  test('插件进程中途退出：报进程崩溃，不悬挂等待', async () => {
    const client = clientOf({ entry: 'plugin-exits.ts', readyTimeoutMs: 5_000 })
    const error = await runToFailure(client)
    expect(error.code).toBe('extensions.host_plugin_crashed')
    expect(client.status.state).toBe('failed')
  })
  test('drain：无调用立即结束；超时未结束的调用取消为 host_plugin_cancelled', async () => {
    const client = clientOf({ entry: 'plugin-tools.ts' })
    await client.start()
    expect(await client.drain(100)).toBe(true)

    const slow = client
      .executeTool({ toolName: 'slow_tool', input: null, timeoutMs: 30_000 })
      .catch((e: unknown) => e)
    await Bun.sleep(100)
    expect(await client.drain(100)).toBe(false)

    const error = await slow
    expect((error as AppError).code).toBe('extensions.host_plugin_cancelled')
    await client.stop('测试结束')
  })

  test('工具调用：结果透传，进度按 callId 回传', async () => {
    const progress: string[] = []
    const client = clientOf({ entry: 'plugin-tools.ts', progress })
    await client.start()

    const echoed = await client.executeTool({ toolName: 'echo_tool', input: { a: 1 }, timeoutMs: 2_000 })
    expect(echoed).toEqual({ text: 'echo:{"a":1}' })

    const failed = await client.executeTool({ toolName: 'fail_tool', input: null, timeoutMs: 2_000 })
    expect(failed).toMatchObject({ text: '业务失败', isError: true })

    const thrown = await client
      .executeTool({ toolName: 'throw_tool', input: null, timeoutMs: 2_000 })
      .catch((e: unknown) => e)
    expect((thrown as AppError).message).toContain('工具内部错误')

    const slow = await client
      .executeTool({ toolName: 'slow_tool', input: null, timeoutMs: 100 })
      .catch((e: unknown) => e)
    expect((slow as AppError).code).toBe('extensions.host_plugin_timeout')
    expect(progress).toContain('开始')

    await client.stop('测试结束')
    const unavailable = await client
      .executeTool({ toolName: 'echo_tool', input: null, timeoutMs: 100 })
      .catch((e: unknown) => e)
    expect((unavailable as AppError).code).toBe('extensions.host_plugin_unavailable')
  })
})
