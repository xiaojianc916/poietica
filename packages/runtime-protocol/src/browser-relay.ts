export interface BrowserRelayEndpoint {
  readonly port: number
}

const RELAY_TOKEN = /^[a-f0-9]{64}$/

export function parseRelayToken(text: string): string | null {
  const token = text.trim()
  return RELAY_TOKEN.test(token) ? token : null
}

export const DISCARDED_TABS_PROTOCOL_VERSION = 1

export interface TabSnapshot {
  tabId: number
  url: string
  title: string
  active: boolean
  discarded: boolean
  windowId: number
  pinned: boolean
  groupId: number
  openerTabId?: number
  status?: string
}

export type RelayRpc =
  | { op: 'attach'; tabId: number; clearForeignFrames?: boolean }
  | { op: 'detach'; tabId: number }
  | {
      op: 'send'
      tabId: number
      sessionId?: string
      method: string
      params?: Record<string, unknown>
      clearForeignFrames?: boolean
    }
  | { op: 'createTab'; url: string; active?: boolean }
  | { op: 'removeTab'; tabId: number }
  | { op: 'activateTab'; tabId: number }
  | {
      op: 'navigateTab'
      tabId: number
      action: 'goto' | 'back' | 'forward' | 'reload'
      url?: string
      timeoutMs: number
    }
  | { op: 'group'; tabIds: number[]; title: string; color: string }
  | { op: 'ungroup'; tabIds: number[] }
  | { op: 'allowDownloads'; url: string }
  | { op: 'nameDownloads'; active: boolean }
  | { op: 'nameDownload'; downloadId: number; filename?: string }
  | { op: 'download'; tabId: number; url: string }
  | { op: 'overlay'; tabId: number; action: 'mount' | 'unmount' | 'hide' | 'show' }

export type RelayInbound =
  | ({ t: 'rpc'; id: number } & RelayRpc)
  | { t: 'reload' }
  | { t: 'input'; tabId: number; input: RelayOverlayInput }
  | { t: 'callResult'; id: number; ok: boolean; result?: unknown; error?: string }

export type RelayOverlayInput =
  | { readonly kind: 'move'; readonly x: number; readonly y: number; readonly buttons?: number }
  | { readonly kind: 'release' | 'wheel'; readonly x: number; readonly y: number }
  | {
      readonly kind: 'press'
      readonly x: number
      readonly y: number
      readonly button: 'left' | 'middle' | 'right' | 'back' | 'forward' | 'none'
      readonly clickCount: number
    }
  | { readonly kind: 'key' }

export type RelayOutbound =
  | {
      t: 'hello'
      instanceId: string
      userAgent: string
      browserVersion: string
      tabs: TabSnapshot[]
      attachedTabIds: number[]
      discardedTabsProtocol: number
    }
  | { t: 'rpcResult'; id: number; ok: true; result: unknown }
  | { t: 'rpcResult'; id: number; ok: false; error: string }
  | { t: 'cdpEvent'; tabId: number; sessionId?: string; method: string; params?: Record<string, unknown> }
  | { t: 'detached'; tabId: number; reason: string; relayInitiated: boolean }
  | { t: 'tabCreated'; tab: TabSnapshot }
  | { t: 'tabUpdated'; tab: TabSnapshot }
  | { t: 'tabRemoved'; tabId: number }

export interface RelayKeepalive {
  readonly t: 'ping'
}
