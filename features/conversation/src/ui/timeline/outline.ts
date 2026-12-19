import type { TranscriptState } from './events'
import type { OutlineEntryJSON, Row } from './model'

export interface TurnMarkView {
  readonly turnId: string
  readonly admissionId: string
  readonly ordinal: number
  readonly prompt: string
  readonly reply: string | null
}

function repliesByTurn(rows: readonly Row[]): Map<number, string[]> {
  const replies = new Map<number, string[]>()
  for (const row of rows) {
    if (row.kind !== 'assistant' || row.text === '') continue
    const held = replies.get(row.turn)
    if (held === undefined) replies.set(row.turn, [row.text])
    else held.push(row.text)
  }
  return replies
}

export function outlineMarksOf(state: TranscriptState, cold: readonly OutlineEntryJSON[]): readonly TurnMarkView[] {
  let firstLoaded = Number.POSITIVE_INFINITY
  for (const ordinal of state.turns.values()) {
    if (ordinal < firstLoaded) firstLoaded = ordinal
  }
  const marks: TurnMarkView[] = []
  for (const entry of cold) {
    if (entry.ordinal >= firstLoaded) continue
    marks.push({
      turnId: entry.turnId,
      admissionId: entry.turnId,
      ordinal: entry.ordinal,
      prompt: entry.prompt,
      reply: entry.reply ?? null,
    })
  }
  const replies = repliesByTurn(state.rows)
  const loaded: { readonly ordinal: number; readonly mark: TurnMarkView }[] = []
  for (const [turnId, info] of state.turnOutline) {
    if (!info.isUser) continue
    const said = replies.get(info.ordinal)
    loaded.push({
      ordinal: info.ordinal,
      mark: {
        turnId,
        admissionId: info.admissionId,
        ordinal: info.ordinal,
        prompt: info.prompt,
        reply: said === undefined ? null : said.join('\n\n'),
      },
    })
  }
  loaded.sort((left, right) => left.ordinal - right.ordinal)
  for (const entry of loaded) marks.push(entry.mark)
  return marks
}
