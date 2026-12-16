import type { TranscriptState } from './events'
import type { OutlineEntryJSON, Row } from './model'

/*
 * 时间线目录（minimap 的格子，照旧 transcript-projector 的 outlineOf / markOf）：
 * 定义域是整条对话的 user/cron 轮次，尚未载入的冷条目（快照 outline）排在已载入的轮次之前；
 * admissionId = triggerPromptId ?? turnId；reply 是这一轮全部 assistant 文本按空行连接。
 */

export interface TurnMarkView {
  readonly turnId: string
  readonly admissionId: string
  readonly ordinal: number
  readonly prompt: string
  readonly reply: string | null
}

function replyOfRows(rows: readonly Row[], ordinal: number): string | null {
  const said: string[] = []
  for (const row of rows) {
    if (row.turn !== ordinal || row.kind !== 'assistant' || row.text === '') continue
    said.push(row.text)
  }
  return said.length === 0 ? null : said.join('\n\n')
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
        reply: replyOfRows(state.rows, info.ordinal),
      },
    })
  }
  loaded.sort((left, right) => left.ordinal - right.ordinal)
  for (const entry of loaded) marks.push(entry.mark)
  return marks
}
