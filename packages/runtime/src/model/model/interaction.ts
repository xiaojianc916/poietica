import type { InteractionId } from './ids'

export type InteractionKind = 'approval' | 'question' | 'plan' | 'confirm' | 'select' | 'input'

export type InteractionState = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'answered' | 'dismissed'

export interface ApprovalRequest {
  readonly toolName: string
  readonly title: string
  readonly detail: string
  readonly allowSessionScope: boolean
  readonly risk?: 'low' | 'medium' | 'high'
  readonly rule?: string
  readonly category?: string
  readonly reason?: string
}

export interface PlanRequest {
  readonly title: string
  readonly planFilePath: string
  readonly planMarkdown: string
}

export interface InteractionQuestionOption {
  readonly id: string
  readonly label: string
  readonly description?: string
}

export interface InteractionQuestion {
  readonly id: string
  readonly prompt: string
  readonly context?: string
  readonly header?: string
  readonly multiple: boolean
  readonly allowCustom: boolean
  readonly options: readonly InteractionQuestionOption[]
}

export interface QuestionRequest {
  readonly questions: readonly InteractionQuestion[]
}

export interface ConfirmRequest {
  readonly title: string
  readonly message: string
}

export interface SelectRequest {
  readonly title: string
  readonly options: readonly string[]
}

export interface InputRequest {
  readonly title: string
  readonly placeholder?: string
  readonly multiline: boolean
}

export interface ApprovalResponse {
  readonly decision: 'approve' | 'reject'
  readonly scope: 'once' | 'session'
  readonly feedback?: string
}

export interface PlanResponse {
  readonly decision: 'approve' | 'reject' | 'revise'
  readonly feedback?: string
}

export interface QuestionAnswerValue {
  readonly selected: readonly string[]
  readonly custom?: string
}

export interface QuestionResponse {
  readonly answers: Readonly<Record<string, QuestionAnswerValue>>
}

export interface ConfirmResponse {
  readonly value: boolean
}

export interface SelectResponse {
  readonly value?: string
}

export interface InputResponse {
  readonly value?: string
}

interface InteractionBase {
  readonly interactionId: InteractionId
  readonly toolCallId?: string
  readonly state: InteractionState
}

export interface ApprovalInteraction extends InteractionBase {
  readonly interactionKind: 'approval'
  readonly request: ApprovalRequest
  readonly response?: ApprovalResponse
}

export interface PlanInteraction extends InteractionBase {
  readonly interactionKind: 'plan'
  readonly request: PlanRequest
  readonly response?: PlanResponse
}

export interface QuestionInteraction extends InteractionBase {
  readonly interactionKind: 'question'
  readonly request: QuestionRequest
  readonly response?: QuestionResponse
}

export interface ConfirmInteraction extends InteractionBase {
  readonly interactionKind: 'confirm'
  readonly request: ConfirmRequest
  readonly response?: ConfirmResponse
}

export interface SelectInteraction extends InteractionBase {
  readonly interactionKind: 'select'
  readonly request: SelectRequest
  readonly response?: SelectResponse
}

export interface InputInteraction extends InteractionBase {
  readonly interactionKind: 'input'
  readonly request: InputRequest
  readonly response?: InputResponse
}

export type TranscriptInteraction =
  | ApprovalInteraction
  | PlanInteraction
  | QuestionInteraction
  | ConfirmInteraction
  | SelectInteraction
  | InputInteraction
