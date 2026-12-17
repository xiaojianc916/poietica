import type { InteractionAnswer } from '@poietica/runtime-protocol'
import type { InteractionDraft } from './broker'

const APPROVAL_LINE = 'Allow tool:'

export interface ApprovalPrompt {
  readonly tool: string
  readonly detail: string | null
}

export function approvalToolOf(title: string): string | null {
  const line = findLine(title)
  if (line === undefined) return null
  const tool = line.trim().slice(APPROVAL_LINE.length).trim()
  return tool === '' ? null : tool
}

export function approvalDetailOf(title: string): string | null {
  const lines = title.split('\n')
  const at = lines.findIndex((line) => line.trim().startsWith(APPROVAL_LINE))
  const said = (at === -1 ? title : lines.slice(at + 1).join('\n')).trim()
  return said === '' ? null : said
}

export function approvalInteraction(
  prompt: ApprovalPrompt,
  options: { readonly allowSessionScope?: boolean } = {},
): InteractionDraft {
  return {
    kind: 'approval',
    tool: prompt.tool,
    title: `允许使用工具：${prompt.tool}`,
    detail: prompt.detail ?? '',
    allowSessionScope: options.allowSessionScope ?? true,
  }
}

export function approvalGrantsSession(answer: InteractionAnswer): boolean {
  return answer.kind === 'approval' && answer.decision === 'approve' && answer.scope === 'session'
}

function findLine(title: string): string | undefined {
  return title.split('\n').find((entry) => entry.trim().startsWith(APPROVAL_LINE))
}
