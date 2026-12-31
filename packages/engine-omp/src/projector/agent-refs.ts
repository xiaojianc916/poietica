import type { AgentRef } from '@poietica/runtime/model'

export const TASK_TOOL = 'task'

const AGENT_ID = /^[A-Za-z0-9._-]{1,128}$/

export function isSubagentChannelId(agentId: string): boolean {
  return AGENT_ID.test(agentId) && agentId !== 'main' && agentId !== '.' && agentId !== '..'
}

function idsIn(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  const ids: string[] = []
  for (const entry of value) {
    const id = typeof entry === 'object' && entry !== null ? (entry as { readonly id?: unknown }).id : undefined
    if (typeof id === 'string' && isSubagentChannelId(id)) ids.push(id)
  }
  return ids
}

export function agentRefsOf(toolName: string, output: unknown): readonly AgentRef[] | undefined {
  if (toolName !== TASK_TOOL || typeof output !== 'object' || output === null) return undefined
  const details = (output as { readonly details?: unknown }).details
  if (typeof details !== 'object' || details === null) return undefined
  const record = details as { readonly progress?: unknown; readonly results?: unknown }
  const ids = [...new Set([...idsIn(record.progress), ...idsIn(record.results)])]
  return ids.length === 0 ? undefined : ids.map((agentId) => ({ agentId, role: 'child' as const }))
}
