import type {
  ExtToRelayMessage,
  DISCARDED_TABS_PROTOCOL_VERSION as OmpDiscardedTabsProtocolVersion,
  TabSnapshot as OmpTabSnapshot,
  RelayToExtMessage,
} from '@oh-my-pi/pi-coding-agent/tools/browser/relay/protocol'
import type {
  DISCARDED_TABS_PROTOCOL_VERSION,
  RelayInbound,
  RelayOutbound,
  TabSnapshot,
} from '@poietica/runtime-protocol'

type Assignable<From, To> = [From] extends [To] ? true : false
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Assert<T extends true> = T

export type BrowserRelayConformance = [
  Assert<Assignable<RelayToExtMessage, RelayInbound>>,
  Assert<Assignable<RelayOutbound, ExtToRelayMessage>>,
  Assert<Same<TabSnapshot, OmpTabSnapshot>>,
  Assert<Same<typeof DISCARDED_TABS_PROTOCOL_VERSION, typeof OmpDiscardedTabsProtocolVersion>>,
]
