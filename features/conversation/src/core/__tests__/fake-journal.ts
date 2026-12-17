import type { JournalService } from '@poietica/feature-journal/core-api'

export function fakeJournal(): JournalService {
  return {
    append: () => 0,
    appendAndStamp: (_threadId, _agentId, events) => events,
    read: () => [],
    readTyped: () => [],
    query: () => [],
    latestSeq: () => 0,
    integrity: () => ({ ok: true, gaps: [], segments: [], corruptSegments: [] }),
    clear: () => 0,
  }
}
