import type { JournalService } from '../../../services/journal'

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
