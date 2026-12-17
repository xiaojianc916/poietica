import { type Disposable, Emitter } from '@poietica/foundation'
import { decodeMessage, encodeMessage, isDecodeFailure } from './frame'
import type { RpcMessage } from './messages'
import type { Transport } from './transport'

export function transportPair(): [Transport, Transport] {
  const make = () => ({ messages: new Emitter<RpcMessage>(), closes: new Emitter<string>(), closed: false })
  const a = make()
  const b = make()
  const closeBoth = (reason: string): void => {
    for (const side of [a, b]) {
      if (side.closed) continue
      side.closed = true
      side.closes.fire(reason)
    }
  }
  const endpoint = (self: typeof a, peer: typeof a): Transport => ({
    send(message) {
      if (self.closed) return
      const copy = decodeMessage(encodeMessage(message))
      if (isDecodeFailure(copy)) throw new Error(`transportPair：消息无法往返编码（${copy.failure}）`)
      queueMicrotask(() => {
        if (!peer.closed) peer.messages.fire(copy)
      })
    },
    onMessage: (listener): Disposable => self.messages.event(listener),
    onClose: (listener): Disposable => self.closes.event(listener),
    close: (reason) => closeBoth(reason),
  })
  return [endpoint(a, b), endpoint(b, a)]
}
