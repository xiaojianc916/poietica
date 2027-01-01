import { describe, expect, test } from 'bun:test'
import { openDatabase } from '@poietica/storage/sqlite'
import type { SubmissionRow } from '../../../services/runs'
import { createSubmissionsRepository } from '../../runs'
import { createThreadsRepository } from '../../threads'
import { migrations } from '../migrations'

function fresh() {
  const db = openDatabase(':memory:')
  const mdb = db.forModule('conversation')
  for (const m of migrations) mdb.exec(m.sql)
  const threads = createThreadsRepository(mdb)
  for (const id of ['th-1', 'th-2'])
    threads.insert({
      id,
      workspaceId: 'ws',
      sourceWorkspaceId: 'ws',
      worktreeRequested: false,
      worktreeFrom: null,
      worktreeName: null,
      worktreePath: null,
      worktreeBranch: null,
      worktreeBaseCommit: null,
      worktreeRepositoryRoot: null,
      worktreeWorkspaceId: null,
      worktreeLocked: false,
      worktreeOwned: true,
      worktreeRestoring: false,
      title: id,
      titleSource: 'auto',
      posture: 'default' as never,
      origin: 'user',
      sessionId: null,
      sessionFile: null,
      forkedFrom: null,
      pinned: false,
      archived: false,
      initialModel: null,
      initialThinking: null,
      createdAt: 0,
      updatedAt: 0,
    })
  return { db, repo: createSubmissionsRepository(mdb) }
}

function row(clientTurnId: string, patch: Partial<SubmissionRow> = {}): SubmissionRow {
  return {
    clientTurnId,
    threadId: 'th-1',
    origin: 'user',
    text: `text of ${clientTurnId}`,
    attachments: [{ id: 'a1', name: 'x.png', kind: 'image', mime: 'image/png', size: 1 } as never],
    skills: ['s1'],
    requestedAs: 'turn',
    status: 'pending',
    turnId: null,
    error: null,
    rev: 1,
    createdAt: 10,
    updatedAt: 10,
    ...patch,
  }
}

describe('update：一条语句改完并带回新行', () => {
  test('只改给了的列，rev 自增；其余列原样带回', () => {
    const { db, repo } = fresh()
    repo.insert(row('c1', { error: { code: 'e', message: 'm' } }))

    const next = repo.update('c1', { status: 'started', turnId: 't1' })
    expect(next).toEqual(row('c1', { status: 'started', turnId: 't1', error: { code: 'e', message: 'm' }, rev: 2 }))
    expect(repo.get('c1')).toEqual(next)

    expect(repo.update('c1', { status: 'pending', turnId: null, error: null })).toEqual(
      row('c1', { status: 'pending', rev: 3 }),
    )
    expect(repo.update('c1', { status: 'failed', error: { code: 'x', message: 'y' } })?.error).toEqual({
      code: 'x',
      message: 'y',
    })
    db.close()
  })
})

describe('failUndelivered：一条语句收完', () => {
  test('只收 pending / queued，按创建先后返回，rev 各自 +1', () => {
    const { db, repo } = fresh()
    repo.insert(row('c3', { createdAt: 30, status: 'queued', requestedAs: 'followUp' }))
    repo.insert(row('c1', { createdAt: 10 }))
    repo.insert(row('c2', { createdAt: 20, status: 'started', turnId: 't1' }))
    repo.insert(row('c0', { createdAt: 30, threadId: 'th-2' }))
    repo.insert(row('c4', { createdAt: 40, status: 'failed', error: { code: 'old', message: 'old' } }))

    const error = { code: 'conversation.core_restarted', message: 'restarted' }
    const failed = repo.failUndelivered(error)
    expect(failed.map((r) => r.clientTurnId)).toEqual(['c1', 'c0', 'c3'])
    for (const r of failed) {
      expect(r.status).toBe('failed')
      expect(r.error).toEqual(error)
      expect(r.rev).toBe(2)
      expect(repo.get(r.clientTurnId)).toEqual(r)
    }
    expect(repo.get('c2')?.status).toBe('started')
    expect(repo.get('c4')?.error).toEqual({ code: 'old', message: 'old' })
    expect(repo.failUndelivered(error)).toEqual([])
    db.close()
  })
})
