import { isDecodeFailure, joinRelayParts } from './frame'
import type { RpcMessage } from './messages'
import { isRpcMessage } from './transport-core'

export const IPC_CHANNEL = 'poietica:rpc'
export const BRIDGE_GLOBAL = '__poieticaBridge'

export interface WindowBridge {
  send(message: RpcMessage): void
  onMessage(listener: (message: RpcMessage) => void): () => void
  pathForFile(file: object): string
}

export interface PreloadBridge {
  send(message: RpcMessage): void
  onMessage(listener: (message: unknown, payloadJson?: string) => void): () => void
  pathForFile(file: object): string
}

export function windowBridgeFromPreload(
  preload: PreloadBridge,
  onBad: (sample: string) => void = () => undefined,
): WindowBridge {
  return {
    send: (message) => preload.send(message),
    onMessage: (listener) =>
      preload.onMessage((message, payloadJson) => {
        if (typeof payloadJson !== 'string') {
          if (isRpcMessage(message)) listener(message)
          else onBad('[not jsonrpc] (object)')
          return
        }
        const joined = joinRelayParts(message, payloadJson)
        if (isDecodeFailure(joined)) onBad(`[${joined.failure}] ${payloadJson.slice(0, 200)}`)
        else listener(joined)
      }),
    pathForFile: (file) => preload.pathForFile(file),
  }
}
