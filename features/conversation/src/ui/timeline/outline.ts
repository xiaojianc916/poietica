import type { TranscriptState } from './events'
import type { OutlineEntryJSON, Row } from './model'
import { replyTextOfTurn } from './reply-plan'

export interface TurnMarkView {
  readonly turnId: string
  readonly admissionId: string
  readonly ordinal: number
  readonly prompt: string
  readonly replyOf: () => string | null
}

export function outlineMarksOf(
  state: TranscriptState,
  cold: readonly OutlineEntryJSON[],
  rowsOf: () => readonly Row[],
): readonly TurnMarkView[] {
  let firstLoaded = Number.POSITIVE_INFINITY
  for (const ordinal of state.turns.values()) {
    if (ordinal < firstLoaded) firstLoaded = ordinal
  }
  const marks: TurnMarkView[] = []
  for (const entry of cold) {
    if (entry.ordinal >= firstLoaded) continue
    const reply = entry.reply ?? null
    marks.push({
      turnId: entry.turnId,
      admissionId: entry.turnId,
      ordinal: entry.ordinal,
      prompt: entry.prompt,
      replyOf: () => reply,
    })
  }
  const loaded: { readonly ordinal: number; readonly mark: TurnMarkView }[] = []
  for (const [turnId, info] of state.turnOutline) {
    if (!info.isUser) continue
    loaded.push({
      ordinal: info.ordinal,
      mark: {
        turnId,
        admissionId: info.admissionId,
        ordinal: info.ordinal,
        prompt: info.prompt,
        replyOf: () => replyTextOfTurn(rowsOf(), info.ordinal),
      },
    })
  }
  loaded.sort((left, right) => left.ordinal - right.ordinal)
  for (const entry of loaded) marks.push(entry.mark)
  return marks
}
