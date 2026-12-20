import { statSync } from 'node:fs'
import { type Disposable, toDisposable } from '@poietica/foundation'

export interface AgentFileChange {
  readonly models: boolean
  readonly config: boolean
}

export interface WatchAgentFilesOptions {
  readonly modelsFile: string
  readonly configFile: string
  readonly intervalMs: number
  readonly onChange: (change: AgentFileChange) => void | Promise<void>
}

function stampOf(file: string): string {
  try {
    const st = statSync(file)
    return `${String(st.mtimeMs)}:${String(st.size)}`
  } catch {
    return ''
  }
}

/**
 * 外部进程（如 magpie 插件）直接写 omp 的 models.yml / config.yml 时没有经过 Poietica 的写入口，
 * 只能按文件指纹轮询发现；用轮询而非 fs.watch，Windows 上原子替换与新建文件的事件不可靠。
 */
export function watchAgentFiles(o: WatchAgentFilesOptions): Disposable {
  let models = stampOf(o.modelsFile)
  let config = stampOf(o.configFile)
  let pending: { models: boolean; config: boolean } | null = null
  let running = false

  const flush = async (): Promise<void> => {
    if (running) return
    running = true
    try {
      while (pending !== null) {
        const change = pending
        pending = null
        await o.onChange(change)
      }
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => {
    const nextModels = stampOf(o.modelsFile)
    const nextConfig = stampOf(o.configFile)
    const modelsChanged = nextModels !== models
    const configChanged = nextConfig !== config
    if (!modelsChanged && !configChanged) return
    models = nextModels
    config = nextConfig
    pending = {
      models: modelsChanged || pending?.models === true,
      config: configChanged || pending?.config === true,
    }
    void flush().catch(() => undefined)
  }, o.intervalMs)
  ;(timer as { unref?: () => void }).unref?.()

  return toDisposable(() => {
    clearInterval(timer)
  })
}
