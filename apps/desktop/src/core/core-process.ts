/*
 * Core 子进程：nsh process 的启动、退出原因与 stdin 写入。
 * nsh 的 stdin 有单次写入上限，大帧由 StdinWriter 按完整帧串行切片写入。
 */

import { spawnCore } from '../host/platform'
import { StdinWriter } from './stdin-writer'

export interface CoreProcessListeners {
  readonly onLine: (line: string) => void
  readonly onStderr: (line: string) => void
  readonly onExit: (reason: string) => void
}

type CoreChild = ReturnType<typeof spawnCore>

export class CoreProcess {
  #child: CoreChild | undefined
  readonly #writer = new StdinWriter()

  get running(): boolean {
    return this.#child !== undefined
  }

  start(dataRoot: string, listeners: CoreProcessListeners): void {
    const child = spawnCore(dataRoot)
    this.#child = child
    this.#writer.setTarget(child)
    child.on('stdout', (line) => listeners.onLine(line))
    child.on('stderr', (line) => listeners.onStderr(line))
    child.on('exit', (result) => {
      if (this.#child === child) {
        this.#child = undefined
        this.#writer.setTarget(undefined)
      }
      listeners.onExit(String(result.code ?? result.signal ?? '?'))
    })
  }

  kill(): void {
    this.#child?.kill()
  }

  write(text: string): Promise<void> {
    return this.#writer.write(text)
  }
}
