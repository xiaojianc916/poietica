export const HOST_EVENT_WHITELIST = ['conversation.turnSettled', 'conversation.submissionFailed'] as const

export type HostEventName = (typeof HOST_EVENT_WHITELIST)[number]

const NAMES: ReadonlySet<string> = new Set(HOST_EVENT_WHITELIST)

export function isHostEventName(name: string): name is HostEventName {
  return NAMES.has(name)
}
