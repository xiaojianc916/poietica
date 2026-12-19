import { describe, expect, test } from 'bun:test'
import {
  checkStateOf,
  ISSUE_LIST_QUERY,
  mergeStatusOf,
  mergeTimeline,
  PULL_DRAFT_MUTATION,
  PULL_LIST_QUERY,
  PULL_NODE_ID_QUERY,
  PULL_READY_MUTATION,
  type RawIssueNode,
  type RawPullNode,
  toComment,
  toIssue,
  toIssueSummary,
  toPull,
  toSummary,
} from '../github-model'

function pullNode(over: Partial<RawPullNode> = {}): RawPullNode {
  return {
    number: 3,
    title: 'refactor(plugins): give installed ledger one native owner',
    state: 'OPEN',
    isDraft: false,
    createdAt: '2026-08-26T15:38:20Z',
    updatedAt: '2026-09-08T16:07:58Z',
    mergedAt: null,
    mergeable: 'CONFLICTING',
    mergeStateStatus: 'DIRTY',
    additions: 553,
    deletions: 358,
    changedFiles: 6,
    headRefName: 'refactor/plugin-ledger-ownership',
    baseRefName: 'main',
    url: 'https://github.com/xiaojianc916/poietica/pull/3',
    body: 'Summary\n\nmove it',
    author: { login: 'xiaojianc916', avatarUrl: 'https://avatars.example/u/1' },
    reviewDecision: null,
    comments: { totalCount: 0 },
    reviews: { totalCount: 0 },
    commits: { totalCount: 4 },
    labels: { nodes: [{ name: 'refactor' }] },
    statusCheckRollup: {
      contexts: {
        nodes: [
          { __typename: 'CheckRun', name: 'Frontend', conclusion: 'SUCCESS', status: 'COMPLETED' },
          { __typename: 'CheckRun', name: 'Rust', conclusion: 'FAILURE', status: 'COMPLETED' },
          { __typename: 'CheckRun', name: 'Windows Desktop', conclusion: 'FAILURE', status: 'COMPLETED' },
        ],
      },
    },
    ...over,
  }
}

function issueNode(over: Partial<RawIssueNode> = {}): RawIssueNode {
  return {
    __typename: 'Issue',
    number: 5,
    title: '修一下审查页的窄窗布局',
    state: 'OPEN',
    createdAt: '2026-09-01T08:00:00Z',
    updatedAt: '2026-09-02T09:00:00Z',
    closedAt: null,
    url: 'https://github.com/xiaojianc916/poietica/issues/5',
    author: { login: 'alice', avatarUrl: 'https://avatars.example/u/alice' },
    body: '这是议题正文',
    comments: { totalCount: 2 },
    labels: { nodes: [{ name: 'bug' }, { name: 'ui' }] },
    ...over,
  }
}

describe('合并可行性与检查项', () => {
  test('冲突 > 草稿 > mergeStateStatus 分档；读不出来说 unknown', () => {
    const of = (over: Partial<RawPullNode>): string => mergeStatusOf({ number: 1, title: 't', ...over })
    expect(of({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })).toBe('conflicting')
    expect(of({ isDraft: true, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' })).toBe('draft')
    expect(of({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' })).toBe('clean')
    expect(of({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED' })).toBe('blocked')
    expect(of({ mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' })).toBe('behind')
    expect(of({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' })).toBe('unknown')
  })

  test('CheckRun 看结论，StatusContext 看状态', () => {
    expect(checkStateOf({ __typename: 'CheckRun', conclusion: 'SUCCESS' })).toBe('success')
    expect(checkStateOf({ __typename: 'CheckRun', conclusion: 'FAILURE' })).toBe('failure')
    expect(checkStateOf({ __typename: 'CheckRun', conclusion: 'TIMED_OUT' })).toBe('failure')
    expect(checkStateOf({ __typename: 'CheckRun', conclusion: 'SKIPPED' })).toBe('skipped')
    expect(checkStateOf({ __typename: 'CheckRun', conclusion: 'NEUTRAL' })).toBe('neutral')
    expect(checkStateOf({ __typename: 'CheckRun', conclusion: null })).toBe('pending')
    expect(checkStateOf({ __typename: 'StatusContext', state: 'SUCCESS' })).toBe('success')
    expect(checkStateOf({ __typename: 'StatusContext', state: 'FAILURE' })).toBe('failure')
    expect(checkStateOf({ __typename: 'StatusContext', state: 'ERROR' })).toBe('failure')
    expect(checkStateOf({ __typename: 'StatusContext', state: 'PENDING' })).toBe('pending')
  })
})

describe('PR 与议题映射', () => {
  test('详情字段逐个落位：状态、分支、计数、检查项、标签', () => {
    const pull = toPull(pullNode())
    expect(pull.number).toBe(3)
    expect(pull.state).toBe('open')
    expect(pull.draft).toBe(false)
    expect(pull.author).toBe('xiaojianc916')
    expect(pull.headBranch).toBe('refactor/plugin-ledger-ownership')
    expect(pull.baseBranch).toBe('main')
    expect(pull.additions).toBe(553)
    expect(pull.deletions).toBe(358)
    expect(pull.changedFiles).toBe(6)
    expect(pull.commits).toBe(4)
    expect(pull.mergeStatus).toBe('conflicting')
    expect(pull.reviewState).toBe('none')
    expect(pull.labels).toEqual(['refactor'])
    expect(pull.checks.map((check) => check.name)).toEqual(['Frontend', 'Rust', 'Windows Desktop'])
    expect(pull.checks.map((check) => check.state)).toEqual(['success', 'failure', 'failure'])
  })

  test('merged / closed 都认得出来', () => {
    expect(toSummary(pullNode({ state: 'MERGED', mergedAt: '2026-09-09T00:00:00Z' })).state).toBe('merged')
    expect(toSummary(pullNode({ state: 'CLOSED' })).state).toBe('closed')
  })

  test('列表摘要与详情形状分开', () => {
    const summary = toSummary(pullNode())
    expect(summary.mergeStatus).toBe('conflicting')
    expect(Object.keys(summary)).not.toContain('body')
    expect(Object.keys(summary)).not.toContain('checks')
  })

  test('议题摘要与详情：正文、标签、评论数落位，closed 状态可读', () => {
    const issue = toIssue(issueNode())
    expect(issue.body).toBe('这是议题正文')
    expect(issue.labels).toEqual(['bug', 'ui'])
    expect(issue.comments).toBe(2)
    expect(issue.state).toBe('open')
    expect(toIssueSummary(issueNode({ state: 'CLOSED', closedAt: '2026-09-03T00:00:00Z' }))).toMatchObject({
      number: 5,
      state: 'closed',
      closedAt: '2026-09-03T00:00:00Z',
    })
  })

  test('REST 评论与评审合成一条时间线，按时间升序', () => {
    const comment = toComment(
      {
        id: 11,
        user: { login: 'a', avatar_url: 'https://avatars.example/a' },
        body: 'first',
        created_at: '2026-09-01T00:00:00Z',
      },
      'comment',
    )
    const review = toComment(
      {
        id: 21,
        user: { login: 'b' },
        body: '',
        submitted_at: '2026-09-02T00:00:00Z',
        state: 'APPROVED',
      },
      'review',
    )
    const timeline = mergeTimeline([review], [comment])
    expect(timeline.map((entry) => entry.author)).toEqual(['a', 'b'])
    expect(timeline[0]?.avatarUrl).toBe('https://avatars.example/a')
    expect(timeline[1]?.kind).toBe('review')
    expect(timeline[1]?.reviewState).toBe('approved')
    expect(timeline[0]?.reviewState).toBeNull()
  })
})

describe('查询形状', () => {
  test('列表只取列表行的字段，正文与重字段留给单条查询', () => {
    for (const heavy of ['body', 'statusCheckRollup', 'mergeStateStatus', 'labels', 'reviewDecision', 'totalCount']) {
      expect(PULL_LIST_QUERY).not.toContain(heavy)
    }
    expect(ISSUE_LIST_QUERY).not.toContain('body')
    expect(ISSUE_LIST_QUERY).not.toContain('comments')
    expect(PULL_NODE_ID_QUERY).toContain('pullRequest(number: $number) { id }')
    expect(PULL_DRAFT_MUTATION).toContain('convertPullRequestToDraft')
    expect(PULL_READY_MUTATION).toContain('markPullRequestReadyForReview')
  })
})
