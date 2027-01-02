import type { NotificationParams, ResultOf } from '@poietica/rpc/contract'
import type { AgentEvent, TranscriptPage } from '@poietica/runtime/model'
import type { conversationContract, TurnState } from '../../contract/conversation'
import type { TimelineEventsNotice, TimelineResetNotice } from '../../services/timeline'

type EventsParams = NotificationParams<typeof conversationContract, 'timeline.events'>
type ResetParams = NotificationParams<typeof conversationContract, 'timeline.reset'>
type PageResult = ResultOf<typeof conversationContract, 'timeline.page'>
type CatchUpResult = ResultOf<typeof conversationContract, 'timeline.catchUp'>
type SnapshotResult = ResultOf<typeof conversationContract, 'timeline.subscribe'>

export function wireEventsNotice(p: TimelineEventsNotice): EventsParams {
  return p as unknown as EventsParams
}

export function wireResetNotice(p: TimelineResetNotice): ResetParams {
  return p as unknown as ResetParams
}

export function wirePage(page: TranscriptPage): PageResult {
  return page as unknown as PageResult
}

export function wireSnapshot(
  page: TranscriptPage,
  epoch: number,
  seq: number,
  submissions: readonly import('../../contract/conversation').SubmissionView[],
  turnState: TurnState,
): SnapshotResult {
  return {
    page: page as unknown as SnapshotResult['page'],
    epoch,
    seq,
    submissions: [...submissions],
    turnState,
  }
}

export function wireCatchUp(r: {
  batches: { seq: number; events: readonly AgentEvent[] }[]
  latestSeq: number
  complete: boolean
}): CatchUpResult {
  return r as unknown as CatchUpResult
}
