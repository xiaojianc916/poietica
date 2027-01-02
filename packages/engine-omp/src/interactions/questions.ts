import {
  fieldContexts as fieldContextsOf,
  fieldQuestions as fieldQuestionsOf,
  type HtmlFormData,
} from '@oh-my-pi/pi-coding-agent/tools/html-form/data'
import type { Interaction } from '@poietica/runtime/contract'
import type { ExtensionAskDialogResult, ExtensionAskDialogResultItem } from '@poietica/runtime/omp-types'
import type { InteractionDraft } from './broker'

export type EngineQuestionGroup = Extract<Interaction, { kind: 'question' }>['questions'][number]

interface UpstreamQuestion {
  readonly id?: unknown
  readonly question?: unknown
  readonly header?: unknown
  readonly options?: unknown
  readonly multi?: unknown
}

interface UpstreamOption {
  readonly label?: unknown
  readonly description?: unknown
}

export function askQuestionsOf(questions: readonly unknown[]): EngineQuestionGroup[] {
  const asked: EngineQuestionGroup[] = []

  for (const [index, raw] of questions.entries()) {
    if (typeof raw !== 'object' || raw === null) continue
    const question = raw as UpstreamQuestion
    if (typeof question.question !== 'string') continue

    const id = typeof question.id === 'string' && question.id !== '' ? question.id : `q${index}`
    const header = typeof question.header === 'string' && question.header !== '' ? question.header : undefined

    asked.push({
      id,
      prompt: question.question,
      ...(header === undefined ? {} : { header }),
      multiple: question.multi === true,
      allowCustom: true,
      options: optionsOf(question.options),
    })
  }

  return asked
}

function optionsOf(options: unknown): EngineQuestionGroup['options'] {
  if (!Array.isArray(options)) return []
  const mapped: { id: string; label: string; description: string | null }[] = []

  for (const raw of options) {
    if (typeof raw !== 'object' || raw === null) continue
    const option = raw as UpstreamOption
    if (typeof option.label !== 'string' || option.label === '') continue
    const description = typeof option.description === 'string' ? option.description.trim() : ''

    mapped.push({
      id: `o${mapped.length}`,
      label: option.label,
      description: description === '' ? null : description,
    })
  }

  return mapped
}

export function questionInteraction(questions: readonly EngineQuestionGroup[]): InteractionDraft {
  return { kind: 'question', questions: [...questions] }
}

type ProductAnswer = { readonly selected: readonly string[]; readonly custom: string | null }

interface ProductResponse {
  readonly answers?: Record<string, ProductAnswer>
  readonly note?: unknown
}

export function askResultOf(
  questions: readonly EngineQuestionGroup[],
  response: unknown,
): ExtensionAskDialogResult | undefined {
  if (typeof response !== 'object' || response === null) return undefined

  const answers = (response as ProductResponse).answers
  if (answers === undefined || Object.keys(answers).length === 0) return undefined

  const note = noteOf((response as ProductResponse).note)
  const results: ExtensionAskDialogResultItem[] = []

  for (const [index, question] of questions.entries()) {
    const answer = answers[question.id]
    if (answer === undefined) return undefined

    const folded = labelsOf(question, answer)
    if (folded === undefined) return undefined

    results.push({
      id: question.id,
      question: question.prompt,
      options: question.options.map((option) => option.label),
      multi: question.multiple,
      selectedOptions: folded.labels,
      ...(folded.text === undefined ? {} : { customInput: folded.text }),
      ...(note === undefined || index > 0 ? {} : { note }),
    })
  }

  return { kind: 'submit', results }
}

function labelsOf(
  question: EngineQuestionGroup,
  answer: ProductAnswer,
): { readonly labels: string[]; readonly text?: string } | undefined {
  const labels = labelsFor(question, answer.selected)
  if (labels === undefined) return undefined
  const text = answer.custom === null ? '' : answer.custom
  return text === '' ? { labels } : { labels, text }
}

function labelsFor(question: EngineQuestionGroup, optionIds: readonly string[]): string[] | undefined {
  const labels: string[] = []
  for (const optionId of optionIds) {
    const label = labelOf(question, optionId)
    if (label === undefined) return undefined
    labels.push(label)
  }
  return labels
}

function labelOf(question: EngineQuestionGroup, optionId: string): string | undefined {
  return question.options.find((option) => option.id === optionId)?.label
}

function noteOf(note: unknown): string | undefined {
  if (typeof note !== 'string') return undefined
  const trimmed = note.trim()
  return trimmed === '' ? undefined : trimmed
}

type ParsedForm = Parameters<typeof fieldQuestionsOf>[0]
type FormField = ParsedForm['fields'][number]

function fieldQuestionOf(question: string, context: string, field: FormField): EngineQuestionGroup {
  if (field.kind === 'text') {
    return { id: field.name, prompt: question, context, multiple: false, allowCustom: true, options: [] }
  }
  return {
    id: field.name,
    prompt: question,
    context,
    multiple: field.multi,
    allowCustom: field.other,
    options: field.options
      .filter((option) => !option.disabled)
      .map((option) => ({
        id: option.value,
        label:
          option.label
            .map((span) => span.text)
            .join('')
            .replace(/\s+/g, ' ')
            .trim() || option.value,
        description: null,
      })),
  }
}

export function formQuestionsOf(form: ParsedForm): EngineQuestionGroup[] {
  const questions = fieldQuestionsOf(form)
  const contexts = fieldContextsOf(form)
  return form.fields
    .filter((field) => field.name !== '')
    .map((field) => fieldQuestionOf(questions.get(field) ?? field.name, contexts.get(field) ?? '', field))
}

export function formResultOf(form: ParsedForm, response: unknown): HtmlFormData | undefined {
  const answers = answersOf(response)
  if (answers === undefined) return undefined

  const data: Record<string, string | number | string[]> = Object.create(null)
  let answered = 0

  for (const field of form.fields) {
    if (field.name === '') continue
    const value = formValueOf(field, answers[field.name])
    if (value === undefined) continue
    data[field.name] = value
    answered += 1
  }

  return answered === 0 ? undefined : data
}

function answersOf(response: unknown): Record<string, unknown> | undefined {
  if (typeof response !== 'object' || response === null) return undefined
  const answers = (response as { readonly answers?: unknown }).answers
  return typeof answers === 'object' && answers !== null ? (answers as Record<string, unknown>) : undefined
}

function formValueOf(field: FormField, raw: unknown): string | number | string[] | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const selected = (raw as { readonly selected?: unknown }).selected
  const custom = (raw as { readonly custom?: unknown }).custom

  if (field.kind === 'text') {
    const text = typeof custom === 'string' ? custom : ''
    return text === '' ? undefined : text
  }

  const picked = Array.isArray(selected) ? selected.filter((value): value is string => typeof value === 'string') : []
  const own = field.options.filter((option) => picked.includes(option.value)).map((option) => option.value)
  const free = typeof custom === 'string' && custom !== '' ? custom : undefined
  if (!field.multi) return own[0] ?? free
  const values = free === undefined ? own : [...own, free]
  return values.length === 0 ? undefined : values
}
