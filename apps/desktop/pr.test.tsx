import type { StubRequest } from 'nsh/test'
import { expect, open, test } from 'nsh/test'

interface RawUser {
  readonly login: string
  readonly avatar_url: string | null
}

interface RawComment {
  readonly id: string
  readonly user: RawUser
  readonly body: string
  readonly created_at: string
}

function ago(ms: number): string {
  return new Date(Date.now() - ms).toISOString()
}

const ALICE_AVATAR = 'https://avatars.githubusercontent.com/u/101?s=64'
const REVIEWER_AVATAR = 'https://avatars.githubusercontent.com/u/202?s=64'

const PULL_12 = {
  number: 12,
  title: '重构审查面板的统计来源',
  state: 'OPEN',
  isDraft: false,
  createdAt: ago(3 * 86_400_000),
  updatedAt: ago(1000),
  mergedAt: null,
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  headRefName: 'refactor/review-stats',
  baseRefName: 'main',
  url: 'https://github.com/xiaojianc/poietica/pull/12',
  author: { login: 'xiaojianc916', avatarUrl: ALICE_AVATAR },
  reviewDecision: 'APPROVED',
  additions: 128,
  deletions: 42,
  changedFiles: 6,
  commits: 3,
  comments: { totalCount: 1 },
  reviews: { totalCount: 1 },
  body: '## 为什么\n\n统计只留一份来源。\n\n- 去掉右坞那份\n- 审查页读同一份',
  labels: { nodes: [{ name: 'refactor' }] },
  statusCheckRollup: {
    contexts: {
      nodes: [
        { __typename: 'CheckRun', name: 'typecheck', conclusion: 'SUCCESS', status: 'COMPLETED' },
        { __typename: 'CheckRun', name: 'bun test', conclusion: 'FAILURE', status: 'COMPLETED' },
        { __typename: 'CheckRun', name: 'lint', conclusion: null, status: 'IN_PROGRESS' },
      ],
    },
  },
}

const PULL_9 = {
  number: 9,
  title: '时间线封条改成可折叠',
  state: 'OPEN',
  isDraft: true,
  createdAt: ago(9 * 86_400_000),
  updatedAt: ago(2000),
  mergedAt: null,
  mergeable: 'CONFLICTING',
  mergeStateStatus: 'DIRTY',
  headRefName: 'feat/seal-fold',
  baseRefName: 'main',
  url: 'https://github.com/xiaojianc/poietica/pull/9',
  author: { login: 'xiaojianc916', avatarUrl: null },
  reviewDecision: null,
  additions: 20,
  deletions: 8,
  changedFiles: 2,
  commits: 1,
  comments: { totalCount: 0 },
  reviews: { totalCount: 0 },
  body: '',
  labels: { nodes: [] },
  statusCheckRollup: { contexts: { nodes: [] } },
}

const ISSUE_5 = {
  __typename: 'Issue',
  number: 5,
  title: '窄窗下右栏压住正文',
  state: 'OPEN',
  createdAt: ago(5 * 86_400_000),
  updatedAt: ago(3_600_000),
  closedAt: null,
  url: 'https://github.com/xiaojianc/poietica/issues/5',
  author: { login: 'reviewer', avatarUrl: REVIEWER_AVATAR },
  body: '## 复现\n\n窗口宽度 1000 时右栏把中间正文压住，需要折下去。',
  comments: { totalCount: 1 },
  labels: { nodes: [{ name: 'bug' }] },
}

function graphqlResponse(request: StubRequest) {
  const body = JSON.parse(request.body ?? '{}') as {
    readonly query?: string
    readonly variables?: Record<string, unknown>
  }
  const query = body.query ?? ''
  const variables = body.variables ?? {}
  if (query.includes('pullRequests(first')) {
    return { body: { data: { repository: { pullRequests: { nodes: [PULL_12, PULL_9] } } } } }
  }
  if (query.includes('issues(first')) {
    return { body: { data: { repository: { issues: { nodes: [ISSUE_5] } } } } }
  }
  if (query.includes('pullRequest(number: $number) { id }')) {
    return { body: { data: { repository: { pullRequest: { id: 'PR_12' } } } } }
  }
  if (query.includes('pullRequest(number: $number)')) {
    const number = Number(variables.number)
    return { body: { data: { repository: { pullRequest: number === 9 ? PULL_9 : PULL_12 } } } }
  }
  if (query.includes('issue(number: $number)')) {
    return { body: { data: { repository: { issue: ISSUE_5 } } } }
  }
  if (query.includes('convertPullRequestToDraft')) {
    return { body: { data: { convertPullRequestToDraft: { clientMutationId: null } } } }
  }
  if (query.includes('markPullRequestReadyForReview')) {
    return { body: { data: { markPullRequestReadyForReview: { clientMutationId: null } } } }
  }
  return { body: { errors: [{ message: `unmatched query: ${query.slice(0, 60)}` }] } }
}

function routes() {
  const comments: Record<number, RawComment[]> = {
    12: [
      {
        id: 'c1',
        user: { login: 'reviewer', avatar_url: REVIEWER_AVATAR },
        body: '这条统计在深色下看不清。',
        created_at: ago(3_600_000),
      },
    ],
    5: [
      {
        id: 'ic1',
        user: { login: 'reviewer', avatar_url: REVIEWER_AVATAR },
        body: '窄窗下确实会挡住。',
        created_at: ago(1_800_000),
      },
    ],
  }
  const state = { merged: '' }
  return {
    state,
    routes: {
      'POST https://api.github.com/graphql': graphqlResponse,
      'GET https://api.github.com/repos/*': (request: StubRequest) => {
        const url = new URL(request.url)
        if (url.pathname.endsWith('/reviews')) return { body: [] }
        const match = /\/issues\/(\d+)\/comments$/u.exec(url.pathname)
        if (match !== null) return { body: comments[Number(match[1])] ?? [] }
        return { status: 404, body: { message: 'Not Found' } }
      },
      'POST https://api.github.com/repos/*': (request: StubRequest) => {
        const url = new URL(request.url)
        const match = /\/issues\/(\d+)\/comments$/u.exec(url.pathname)
        if (match === null) return { status: 404, body: { message: 'Not Found' } }
        const number = Number(match[1])
        const payload = JSON.parse(request.body ?? '{}') as { readonly body?: string }
        const created: RawComment = {
          id: number === 12 ? 'c2' : 'ic2',
          user: { login: 'xiaojianc916', avatar_url: null },
          body: payload.body ?? '',
          created_at: new Date().toISOString(),
        }
        comments[number] = [...(comments[number] ?? []), created]
        return { status: 201, body: created }
      },
      'PUT https://api.github.com/repos/*': (request: StubRequest) => {
        const url = new URL(request.url)
        if (!/\/pulls\/12\/merge$/u.test(url.pathname)) return { status: 404, body: { message: 'Not Found' } }
        const payload = JSON.parse(request.body ?? '{}') as { readonly merge_method?: string }
        state.merged = payload.merge_method ?? ''
        return { body: { merged: true, message: 'Pull Request successfully merged' } }
      },
    },
  }
}

test('code review page uses nsh fetch for GitHub requests', async () => {
  const network = routes()
  const app = await open('./src/spikes/pr-app.tsx', { network: network.routes })
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('重构审查面板的统计来源')), { timeout: 10000 })

  const list = app.texts().join(' | ')
  expect(list).toContain('代码审查')
  expect(list).toContain('时间线封条改成可折叠')
  expect(list).toContain('议题')
  expect(app.layout('label:全部, 3')).not.toBeNull()
  expect(app.layout('label:PR, 2')).not.toBeNull()
  expect(app.layout('label:议题, 1')).not.toBeNull()

  expect(app.layout('id:pr-avatar-12-image')).not.toBeNull()
  expect(app.layout('id:pr-avatar-9-fallback')).not.toBeNull()

  const apiRequests = app.requests().filter((request) => request.url.startsWith('https://api.github.com/'))
  expect(apiRequests.length).toBeGreaterThan(0)
  expect(
    apiRequests.every((request) =>
      Object.entries(request.headers).some(
        ([name, value]) => name.toLowerCase() === 'authorization' && value === 'Bearer test-token',
      ),
    ),
  ).toBe(true)

  expect(app.layout('id:pr-info')).not.toBeNull()
  await app.setViewport(1000, 700)
  await app.waitUntil(() => app.layout('id:pr-info') === null, { timeout: 5000 })
  await app.screenshot('.artifacts/pixel/nsh-pr-narrow.png')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.layout('id:pr-info') !== null, { timeout: 5000 })

  await app.type('id:pr-search', 'https://github.com/xiaojianc/poietica/pull/9/files')
  await app.waitUntil(() => app.layout('id:pr-row-9') !== null && app.layout('id:pr-row-12') === null, {
    timeout: 5000,
  })
  expect(app.layout('id:issue-row-5')).toBeNull()
  await app.press('label:清除搜索')
  await app.waitUntil(() => app.layout('id:pr-row-12') !== null, { timeout: 5000 })
  await app.type('id:pr-search', 'https://github.com/other/repo/pull/12')
  await app.waitUntil(() => app.texts().some((text) => text.includes('没有匹配项')), { timeout: 5000 })
  await app.press('label:清除搜索')
  await app.waitUntil(() => app.layout('id:pr-row-12') !== null, { timeout: 5000 })

  await app.press('label:议题, 1')
  await app.waitUntil(() => app.layout('id:issue-row-5') !== null && app.layout('id:pr-row-12') === null, {
    timeout: 5000,
  })
  await app.press('id:issue-row-5')
  await app.waitUntil(() => app.texts().some((text) => text.includes('窗口宽度 1000 时右栏把中间正文压住')), {
    timeout: 5000,
  })
  const issueDetail = app.texts().join(' | ')
  expect(issueDetail).toContain('窄窗下右栏压住正文')
  expect(issueDetail).toContain('poietica #5')
  expect(issueDetail).toContain('已开启')
  expect(issueDetail).toContain('窄窗下确实会挡住。')
  expect(app.layout('id:pr-info')).toBeNull()

  await app.press('label:全部, 3')
  await app.waitUntil(() => app.layout('id:pr-row-12') !== null, { timeout: 5000 })
  await app.press('id:pr-row-12')
  await app.waitUntil(() => app.texts().some((text) => text.includes('统计只留一份来源')), { timeout: 5000 })
  const detail = app.texts().join(' | ')
  expect(detail).toContain('已开启')
  expect(detail).toContain('poietica #12')
  expect(detail).toContain('refactor/review-stats → main')
  expect(detail).toContain('评论 1')
  expect(detail).toContain('可以合并')
  expect(detail).toContain('已批准')

  await app.press('label:改动')
  await app.waitUntil(() => app.texts().some((text) => text.includes('6 个文件有改动')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('+128')

  await app.press('label:时间线')
  await app.waitUntil(() => app.texts().some((text) => text.includes('动态')), { timeout: 5000 })

  await app.type('id:pr-comment', '收到，我改一下。')
  await app.press('id:pr-comment-send')
  await app.waitUntil(() => app.texts().some((text) => text.includes('收到，我改一下。')), { timeout: 5000 })

  await app.press('label:合并 pull request')
  await app.waitUntil(() => app.texts().some((text) => text.includes('压缩并合并')), { timeout: 5000 })
  await app.press('text:压缩并合并')
  await app.waitUntil(
    () => app.requests().some((request) => request.method === 'PUT' && request.url.endsWith('/pulls/12/merge')),
    { timeout: 5000 },
  )
  expect(network.state.merged).toBe('squash')

  await app.press('text:发送给 agent')
  await app.waitUntil(() => app.texts().some((text) => text.includes('请审查这个 pull request')), { timeout: 5000 })

  expect(app.layout('id:pr-detail-avatar-12-image')).not.toBeNull()
  expect(app.layout('id:comment-avatar-c1-image')).not.toBeNull()
  expect(app.layout('id:comment-avatar-c2-fallback')).not.toBeNull()
  await app.screenshot('.artifacts/pixel/nsh-pr.png')
}, 60_000)
