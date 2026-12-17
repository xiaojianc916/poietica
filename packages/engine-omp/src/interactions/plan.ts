import type { InteractionAnswer } from '@poietica/runtime-protocol'
import type { InteractionDraft } from './broker'

export type PlanDecision = Extract<InteractionAnswer, { kind: 'plan' }>['decision']

export interface PlanProposal {
  readonly title: string
  readonly planFilePath: string
  readonly markdown: string
}

export function planInteraction(proposal: PlanProposal): InteractionDraft {
  return {
    kind: 'plan',
    title: proposal.title,
    planFilePath: proposal.planFilePath,
    planMarkdown: proposal.markdown,
  }
}

export interface PlanOutcome {
  readonly decision: PlanDecision
  readonly feedback: string | null
}

export function planOutcomeOf(answer: InteractionAnswer): PlanOutcome {
  if (answer.kind !== 'plan') return { decision: 'reject', feedback: null }
  if (answer.decision === 'approve') return { decision: 'approve', feedback: answer.feedback }
  if (answer.decision === 'revise') {
    const trimmed = answer.feedback?.trim() ?? ''
    return trimmed === '' ? { decision: 'reject', feedback: null } : { decision: 'revise', feedback: trimmed }
  }
  return { decision: 'reject', feedback: answer.feedback }
}

export function planApprovedText(planFilePath: string): string {
  return `计划已确认：${planFilePath}。按它执行。`
}

export function planRevisionText(planFilePath: string, feedback: string): string {
  return `计划未获批准：${planFilePath}。用户意见：${feedback}。修改计划文件后重新提交。`
}

export function planRejectedText(planFilePath: string): string {
  return `计划被否决：${planFilePath}。不要执行，也不要重新提交，等待用户指示。`
}
