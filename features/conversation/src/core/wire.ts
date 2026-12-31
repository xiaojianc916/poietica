import type { TimelineEventsNotice, TimelineResetNotice } from '@poietica/feature-timeline/core-api'
import type { NotificationParams, ResultOf } from '@poietica/rpc/contract'
import type { AgentEvent, TranscriptPage } from '@poietica/runtime/model'
import type { conversationContract } from '../contract'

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
  submissions: readonly import('../contract').SubmissionView[],
): SnapshotResult {
  return { page: page as unknown as SnapshotResult['page'], epoch, seq, submissions: [...submissions] }
}

export function wireCatchUp(r: {
  batches: { seq: number; events: readonly AgentEvent[] }[]
  latestSeq: number
  complete: boolean
}): CatchUpResult {
  return r as unknown as CatchUpResult
}
