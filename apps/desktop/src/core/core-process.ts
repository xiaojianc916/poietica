/*
 * Core 子进程：nsh process 的启动、退出原因与 stdin 写入。
 * nsh 的 stdin 有单次写入上限，大帧按切片写入并在切片之间让出事件循环。
 */

import { spawnCore } from '../host/platform'
import { stdinSlices } from '../host/stdin-slices'

export interface CoreProcessListeners {
  readonly onLine: (line: string) => void
  readonly onStderr: (line: string) => void
  readonly onExit: (reason: string) => void
}

type CoreChild = ReturnType<typeof spawnCore>

const WRITE_RETRY_LIMIT = 200
const WRITE_RETRY_DELAY_MS = 10

export class CoreProcess {
  #child: CoreChild | undefined

  get running(): boolean {
    return this.#child !== undefined
  }

  start(dataRoot: string, listeners: CoreProcessListeners): void {
    const child = spawnCore(dataRoot)
    this.#child = child
    child.on('stdout', (line) => listeners.onLine(line))
    child.on('stderr', (line) => listeners.onStderr(line))
    child.on('exit', (result) => {
      if (this.#child === child) this.#child = undefined
      listeners.onExit(String(result.code ?? result.signal ?? '?'))
    })
  }

  kill(): void {
    this.#child?.kill()
  }

  async write(text: string): Promise<void> {
    const child = this.#child
    if (child === undefined) throw new Error('core is not running')
    const slices = stdinSlices(text)
    for (const [index, slice] of slices.entries()) {
      await writeSlice(child, slice)
      if (index < slices.length - 1) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
}

async function writeSlice(child: CoreChild, slice: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      child.write(slice)
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (attempt >= WRITE_RETRY_LIMIT || !/queue/i.test(message)) throw error
      await new Promise<void>((resolve) => setTimeout(resolve, WRITE_RETRY_DELAY_MS))
    }
  }
}
