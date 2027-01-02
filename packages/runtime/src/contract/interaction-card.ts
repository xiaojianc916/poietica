import type {
  ApprovalRequest,
  InteractionState,
  QuestionAnswerValue,
  QuestionRequest,
  TranscriptInteraction,
} from '../model'
import type { Interaction, InteractionAnswer } from './values'

export function interactionStateOf(answer: InteractionAnswer | undefined): Exclude<InteractionState, 'pending'> {
  if (answer === undefined || answer.kind === 'dismiss') return 'cancelled'
  if (answer.kind === 'approval') return answer.decision === 'approve' ? 'approved' : 'rejected'
  if (answer.kind === 'plan') {
    if (answer.decision === 'approve') return 'approved'
    return answer.decision === 'revise' ? 'answered' : 'rejected'
  }
  if (answer.kind === 'confirm') return answer.value ? 'approved' : 'rejected'
  return 'answered'
}

function approvalRequestOf(interaction: Extract<Interaction, { kind: 'approval' }>): ApprovalRequest {
  return {
    toolName: interaction.tool,
    title: interaction.title,
    detail: interaction.detail,
    allowSessionScope: interaction.allowSessionScope,
    ...(interaction.risk === undefined ? {} : { risk: interaction.risk }),
    ...(interaction.rule === undefined ? {} : { rule: interaction.rule }),
    ...(interaction.category === undefined ? {} : { category: interaction.category }),
    ...(interaction.reason === undefined ? {} : { reason: interaction.reason }),
  }
}

export function interactionCardOf(
  interaction: Interaction,
  resolution?: { readonly answer: InteractionAnswer | undefined },
): TranscriptInteraction {
  const base = {
    interactionId: interaction.id,
    state: resolution === undefined ? ('pending' as const) : interactionStateOf(resolution.answer),
  }
  const answer = resolution?.answer
  switch (interaction.kind) {
    case 'plan':
      return {
        ...base,
        interactionKind: 'plan',
        request: {
          title: interaction.title,
          planFilePath: interaction.planFilePath,
          planMarkdown: interaction.planMarkdown,
        },
        ...(answer?.kind === 'plan' ? { response: { decision: answer.decision, ...feedbackOf(answer.feedback) } } : {}),
      }
    case 'question':
      return {
        ...base,
        interactionKind: 'question',
        request: questionRequestOf(interaction),
        ...(answer?.kind === 'question' ? { response: { answers: answersOf(answer.answers) } } : {}),
      }
    case 'confirm':
    case 'select':
    case 'input':
      return dialogCardOf(interaction, base, answer)
    case 'approval':
      return {
        ...base,
        interactionKind: 'approval',
        request: approvalRequestOf(interaction),
        ...(answer?.kind === 'approval'
          ? { response: { decision: answer.decision, scope: answer.scope, ...feedbackOf(answer.feedback) } }
          : {}),
      }
  }
}

function dialogCardOf(
  interaction: Extract<Interaction, { kind: 'confirm' | 'select' | 'input' }>,
  base: Pick<TranscriptInteraction, 'interactionId' | 'state'>,
  answer: InteractionAnswer | undefined,
): TranscriptInteraction {
  switch (interaction.kind) {
    case 'confirm':
      return {
        ...base,
        interactionKind: 'confirm',
        request: { title: interaction.title, message: interaction.message },
        ...(answer?.kind === 'confirm' ? { response: { value: answer.value } } : {}),
      }
    case 'select':
      return {
        ...base,
        interactionKind: 'select',
        request: { title: interaction.title, options: [...interaction.options] },
        ...(answer?.kind === 'select' ? { response: chosenOf(answer.value) } : {}),
      }
    case 'input':
      return {
        ...base,
        interactionKind: 'input',
        request: {
          title: interaction.title,
          ...(interaction.placeholder === null ? {} : { placeholder: interaction.placeholder }),
          multiline: interaction.multiline,
        },
        ...(answer?.kind === 'input' ? { response: chosenOf(answer.value) } : {}),
      }
  }
}

function questionRequestOf(interaction: Extract<Interaction, { kind: 'question' }>): QuestionRequest {
  return {
    questions: interaction.questions.map((question) => ({
      id: question.id,
      prompt: question.prompt,
      ...(question.context === undefined ? {} : { context: question.context }),
      ...(question.header === undefined ? {} : { header: question.header }),
      multiple: question.multiple,
      allowCustom: question.allowCustom,
      options: question.options.map((option) => ({
        id: option.id,
        label: option.label,
        ...(option.description === null ? {} : { description: option.description }),
      })),
    })),
  }
}

function answersOf(
  answers: Extract<InteractionAnswer, { kind: 'question' }>['answers'],
): Record<string, QuestionAnswerValue> {
  const out: Record<string, QuestionAnswerValue> = {}
  for (const [id, answer] of Object.entries(answers)) {
    out[id] = { selected: [...answer.selected], ...(answer.custom === null ? {} : { custom: answer.custom }) }
  }
  return out
}

function chosenOf(value: string | null): { readonly value?: string } {
  return value === null ? {} : { value }
}

function feedbackOf(feedback: string | null): { readonly feedback?: string } {
  return feedback === null ? {} : { feedback }
}
