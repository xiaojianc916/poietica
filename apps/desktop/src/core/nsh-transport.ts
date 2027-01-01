/*
 * nsh 子进程流与通用 RPC Transport 之间唯一的适配层。
 * 帧格式、分片解码、请求/通知语义都在 @poietica/rpc；这里只负责写入子进程和把 stdout 行进解码器。
 */

import { type Disposable, Emitter, type Logger } from '@poietica/foundation'
import { encodeLine, FrameDecoder, type RpcMessage, type Transport } from '@poietica/rpc'
export interface FrameWriter {
  write(text: string): Promise<void>
}

export class NshTransport implements Transport {
  readonly #messages = new Emitter<RpcMessage>()
  readonly #closes = new Emitter<string>()
  readonly #decoder: FrameDecoder
  #closed: string | null = null

  constructor(
    private readonly process: FrameWriter,
    private readonly log: Logger,
    private readonly onSendError: (error: unknown) => void,
  ) {
    this.#decoder = new FrameDecoder(
      true,
      (message) => this.#messages.fire(message),
      (text) => this.log.warn('core 杂散输出', { text: text.slice(0, 200) }),
    )
  }

  pushLine(line: string): void {
    this.#decoder.push(`${line}\n`)
  }

  // Core 侧的 stdio 解码不接受帧前缀，写进去的必须是裸 JSON 行；前缀只出现在 Core 的输出里。
  send(message: RpcMessage): void {
    if (this.#closed !== null) return
    this.process.write(encodeLine(message)).catch((error: unknown) => {
      if (this.#closed !== null) return
      this.log.warn('core 写入失败', { error: String(error) })
      this.onSendError(error)
    })
  }

  onMessage(listener: (message: RpcMessage) => void): Disposable {
    return this.#messages.event(listener)
  }

  onClose(listener: (reason: string) => void): Disposable {
    return this.#closes.event(listener)
  }

  close(reason: string): void {
    if (this.#closed !== null) return
    this.#closed = reason
    this.#closes.fire(reason)
  }
}
