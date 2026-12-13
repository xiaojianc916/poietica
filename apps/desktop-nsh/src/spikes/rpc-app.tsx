/*
 * M0/S7 spike：nsh 外壳用 cmd 拉起真实 Core，按 0x1e 帧 + 0x1f 信封收发 JSON-RPC。
 * biome.json 的精确路径例外：单文件演示帧解析/宿主应答的完整分支。
 */
import { mkdir } from 'node:fs/promises'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * M0/S7 spike：nsh 外壳用 cmd 拉起真实 Core，按 `\x1e` 帧 + `\x1f` 信封收发 JSON-RPC。
 *
 * 两个方向：
 *   - Core → Host：信封带 method + id，params 在 `\x1f` 之后的载荷里；这里用最少的 host
 *     处理器应答（凭据租约、偏好读取），否则 Core 停在启动前的依赖上。
 *   - Host → Core：纯 JSON 行写 stdin，id 从 1000 起，与 Core 的请求 id 分开。
 */

const CORE_EXE = 'D:\\xiaojianc\\poietica\\apps\\core\\dist\\poietica-core.exe'
const DATA_ROOT = `${process.dataDir}\\spike-runtime`

const DEFAULT_PREFS = {
  theme: 'system',
  language: 'zh-CN',
  logLevel: 'info',
  general: { sendWithModifier: false, confirmBeforeDelete: true, notifyOnCompletion: true },
  appearance: { density: 'comfortable', reduceMotion: false, messageTimestamps: false },
  modelPicker: { hiddenModels: [], providerOrder: [] },
  updates: { autoCheck: true },
}

interface CoreFrame {
  readonly method?: string
  readonly id?: unknown
  readonly params?: unknown
  readonly result?: unknown
  readonly error?: unknown
}

function RpcSpike() {
  const status = signal('starting')
  const detail = signal('')

  effect(() => {
    let child: ReturnType<typeof process.spawn> | undefined
    let closed = false
    let nextRequestId = 1000
    const pending = new Map<number, (frame: CoreFrame) => void>()

    const send = (message: Record<string, unknown>) => {
      child?.write(`${JSON.stringify(message)}\n`)
    }

    const respond = (id: unknown, result: unknown) => {
      if (typeof id === 'number') send({ jsonrpc: '2.0', id, result })
    }

    const handleHostCall = (frame: CoreFrame) => {
      switch (frame.method) {
        case 'secrets.lease':
          respond(frame.id, { entries: {} })
          return
        case 'secrets.put':
        case 'secrets.delete':
          respond(frame.id, {})
          return
        case 'prefs.get':
        case 'prefs.update':
          respond(frame.id, DEFAULT_PREFS)
          return
        case 'uiState.get':
          respond(frame.id, { value: null })
          return
        default:
          respond(frame.id, {})
      }
    }

    void (async () => {
      try {
        await mkdir(DATA_ROOT, { recursive: true })
        if (closed) return
        child = process.spawn(
          'cmd.exe',
          ['/d', '/c', 'call', CORE_EXE, 'serve', '--data-root', DATA_ROOT, '--log-level', 'info'],
          { stdin: 'pipe', lines: true },
        )
        status.set(`spawned pid ${child.pid}`)

        child.on('stdout', (line) => {
          if (closed) return
          const frameText = line.charCodeAt(0) === 0x1e ? line.slice(1) : line
          const separator = frameText.indexOf('\u001f')
          const envelopeText = separator === -1 ? frameText : frameText.slice(0, separator)
          const payloadText = separator === -1 ? undefined : frameText.slice(separator + 1)
          let envelope: CoreFrame
          try {
            envelope = JSON.parse(envelopeText) as CoreFrame
          } catch {
            detail.set(`bad frame: ${envelopeText.slice(0, 120)}`)
            return
          }

          if (envelope.method !== undefined) {
            const params = payloadText === undefined ? envelope.params : (JSON.parse(payloadText) as unknown)
            const frame: CoreFrame = { ...envelope, params }
            if (envelope.method === 'core.ready') {
              const info = (params ?? {}) as { protocolVersion?: number; coreVersion?: string }
              status.set(`core ready v${info.coreVersion ?? '?'} protocol ${info.protocolVersion ?? '?'}`)
              const id = nextRequestId++
              pending.set(id, (reply) => {
                const result = reply.result as { providers?: unknown[] } | undefined
                status.update(
                  (value) => `${value} · providers ${Array.isArray(result?.providers) ? result.providers.length : '?'}`,
                )
                detail.set(JSON.stringify(reply.result ?? reply.error ?? null).slice(0, 300))
              })
              send({ jsonrpc: '2.0', id, method: 'models.providers', params: {} })
              return
            }
            if (typeof envelope.id === 'number') handleHostCall(frame)
            return
          }

          if (typeof envelope.id === 'number') {
            const waiter = pending.get(envelope.id)
            if (waiter) {
              const payload = payloadText === undefined ? {} : (JSON.parse(payloadText) as CoreFrame)
              pending.delete(envelope.id)
              waiter({
                ...envelope,
                result: payload.result ?? envelope.result,
                error: payload.error ?? envelope.error,
              })
            }
          }
        })

        child.on('stderr', (line) => {
          if (!closed) detail.set(`stderr: ${line.slice(0, 200)}`)
        })

        child.on('exit', (result) => {
          if (!closed) status.update((value) => `${value} · exit ${result.code ?? result.signal ?? '?'}`)
        })
      } catch (error) {
        status.set(`spawn failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })()

    return () => {
      closed = true
      for (const waiter of pending.values()) waiter({ error: 'disposed' })
      pending.clear()
      child?.kill()
    }
  })

  return (
    <View style={{ flex: 1, backgroundColor: '#ffffff', padding: 24, gap: 12 }}>
      <Text testID="rpc-status" style={{ fontSize: 14, color: '#1d1d1d' }}>
        {status()}
      </Text>
      <Text style={{ fontSize: 11, color: '#6b6b6b' }}>{detail()}</Text>
    </View>
  )
}

function App() {
  return (
    <Window id="main" title="RPC Spike" frame="none" defaultSize={{ width: 900, height: 300 }} restoreBounds={false}>
      <RpcSpike />
    </Window>
  )
}

mount(App)
