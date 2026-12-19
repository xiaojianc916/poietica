import { describe, expect, test } from 'bun:test'
import { type GithubAccessFn, GithubClient, GithubError, type GithubFetchFn } from '../github-client'

const REPO = {
  owner: 'xiaojianc916',
  name: 'poietica',
  fullName: 'xiaojianc916/poietica',
  url: 'https://github.com/xiaojianc916/poietica',
}

interface RecordedCall {
  readonly method: string
  readonly url: string
  readonly authorization: string | null
  readonly body: unknown
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function clientWith(
  handler: (call: RecordedCall) => Response | Promise<Response>,
  access: GithubAccessFn = async (refresh) => ({
    token: refresh ? 'new' : 'old',
    repository: REPO,
  }),
) {
  const calls: RecordedCall[] = []
  const accesses: boolean[] = []
  const fetch: GithubFetchFn = async (url, init) => {
    const headers = new Headers(init.headers)
    const call: RecordedCall = {
      method: init.method ?? 'GET',
      url,
      authorization: headers.get('authorization'),
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    }
    calls.push(call)
    return await handler(call)
  }
  const client = new GithubClient({
    access: async (refresh) => {
      accesses.push(refresh)
      return await access(refresh)
    },
    fetch,
  })
  return { client, calls, accesses }
}

describe('请求与凭据', () => {
  test('凭据与版本头落位；上下文只取一次', async () => {
    const { client, calls, accesses } = clientWith((call) => {
      if (call.url.includes('/graphql')) return jsonResponse({ data: { repository: { pullRequests: { nodes: [] } } } })
      return jsonResponse([])
    })
    expect(await client.repository()).toEqual(REPO)
    await Promise.all([client.pullRequests(), client.issueComments(5)])
    expect(accesses).toEqual([false])
    expect(calls).toHaveLength(2)
    expect(calls.every((call) => call.authorization === 'Bearer old')).toBe(true)
  })

  test('401 重新取凭据并重发一次', async () => {
    const { client, calls, accesses } = clientWith((call) => {
      if (call.authorization !== 'Bearer new') return jsonResponse({ message: 'Bad credentials' }, 401)
      return jsonResponse([])
    })
    expect(await client.issueComments(5)).toEqual([])
    expect(accesses).toEqual([false, true])
    expect(calls.map((call) => call.authorization)).toEqual(['Bearer old', 'Bearer new'])
  })

  test('重发仍 401 才算凭据失效', async () => {
    const { client } = clientWith(() => jsonResponse({ message: 'Bad credentials' }, 401))
    const error = await client.issueComments(5).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(GithubError)
    expect((error as GithubError).code).toBe('github_unavailable')
    expect((error as GithubError).message).toContain('凭据已失效')
  })

  test('没凭据不发请求；下次访问重新尝试', async () => {
    let count = 0
    const { client, calls } = clientWith(
      () => jsonResponse({}),
      async () => {
        count += 1
        return { token: null, repository: REPO }
      },
    )
    const error = await client.issueComments(5).catch((cause: unknown) => cause)
    expect((error as GithubError).code).toBe('github_unavailable')
    expect(calls).toHaveLength(0)
    await client.issueComments(5).catch(() => undefined)
    expect(count).toBe(2)
  })

  test('远端不在 GitHub 上时不发网络请求', async () => {
    const { client, calls } = clientWith(
      () => jsonResponse({}),
      async () => ({ token: 'tok', repository: null }),
    )
    const error = await client.pullRequests().catch((cause: unknown) => cause)
    expect((error as GithubError).code).toBe('github_unavailable')
    expect((error as GithubError).message).toContain('不在 GitHub')
    expect(calls).toHaveLength(0)
  })
})

describe('HTTP 与传输失败', () => {
  test('限流、非 2xx、断网、未授权、超时、取消各自归类', async () => {
    const limited = clientWith(() =>
      jsonResponse({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0' }),
    ).client
    expect((await limited.issueComments(5).catch((cause: unknown) => cause)) as GithubError).toMatchObject({
      code: 'github_failed',
    })
    expect(((await limited.issueComments(5).catch((cause: unknown) => cause)) as GithubError).message).toContain('限额')

    const missing = clientWith(() => jsonResponse({ message: 'Not Found' }, 404)).client
    const notFound = (await missing.issueComments(5).catch((cause: unknown) => cause)) as GithubError
    expect(notFound.code).toBe('github_failed')
    expect(notFound.message).toBe('Not Found')
    expect(notFound.status).toBe(404)

    const denied = clientWith(() => {
      const error = new TypeError(
        'Network request failed: fetch GET https://api.github.com is not granted',
      ) as TypeError & {
        code: string
        resource: string
      }
      error.code = 'ERR_ACCESS_DENIED'
      error.resource = 'https://api.github.com/user'
      throw error
    }).client
    const deniedError = (await denied.issueComments(5).catch((cause: unknown) => cause)) as GithubError
    expect(deniedError.message).toContain('未被允许')
    expect(deniedError.message).toContain('https://api.github.com/user')

    const offline = clientWith(() => {
      throw new TypeError('Network request failed: connection refused')
    }).client
    expect(((await offline.issueComments(5).catch((cause: unknown) => cause)) as GithubError).message).toContain(
      '连不上 GitHub',
    )

    const timedOut = clientWith(() => {
      throw new DOMException('The operation timed out', 'TimeoutError')
    }).client
    expect(((await timedOut.issueComments(5).catch((cause: unknown) => cause)) as GithubError).message).toContain(
      '超时',
    )

    const aborter = new AbortController()
    aborter.abort()
    const abortError = new DOMException('aborted', 'AbortError')
    const aborted = clientWith(() => {
      throw abortError
    }).client
    const cancelled = await aborted.issueComments(5, aborter.signal).catch((cause: unknown) => cause)
    expect(cancelled).toBe(abortError)
    expect(cancelled).not.toBeInstanceOf(GithubError)
  })
})

describe('GraphQL 与写操作', () => {
  test('GraphQL 认不出的节点按 missing 归类', async () => {
    const pullMissing = clientWith(() =>
      jsonResponse({
        data: null,
        errors: [{ message: 'Could not resolve to a PullRequest with the number of 999.' }],
      }),
    ).client
    expect((await pullMissing.pullRequest(999).catch((cause: unknown) => cause)) as GithubError).toMatchObject({
      code: 'pull_request_missing',
    })

    const issueMissing = clientWith(() => jsonResponse({ data: { repository: { issue: null } } })).client
    expect((await issueMissing.issue(999).catch((cause: unknown) => cause)) as GithubError).toMatchObject({
      code: 'issue_missing',
    })
  })

  test('列 issue 排掉混进来的 PullRequest，并按 OPEN 查', async () => {
    const { client, calls } = clientWith(() =>
      jsonResponse({
        data: {
          repository: {
            issues: {
              nodes: [
                {
                  __typename: 'Issue',
                  number: 5,
                  title: '议题',
                  state: 'OPEN',
                  createdAt: '2026-09-01T08:00:00Z',
                  updatedAt: '2026-09-02T09:00:00Z',
                  closedAt: null,
                  url: 'https://github.com/xiaojianc916/poietica/issues/5',
                  author: { login: 'alice', avatarUrl: 'https://avatars.example/alice' },
                },
                {
                  __typename: 'PullRequest',
                  number: 6,
                  title: '其实是 PR',
                  state: 'OPEN',
                  createdAt: '2026-09-01T08:00:00Z',
                  updatedAt: '2026-09-02T09:00:00Z',
                  closedAt: null,
                  url: 'https://github.com/xiaojianc916/poietica/pull/6',
                  author: { login: 'bob', avatarUrl: null },
                },
              ],
            },
          },
        },
      }),
    )
    const issues = await client.issues()
    expect(issues.map((issue) => issue.number)).toEqual([5])
    expect(issues[0]).toMatchObject({ author: 'alice', avatarUrl: 'https://avatars.example/alice' })
    const body = calls[0]?.body as { readonly query?: string; readonly variables?: unknown } | undefined
    expect(body?.query ?? '').toContain('issues(first: 50')
    expect(body?.variables).toEqual({ owner: 'xiaojianc916', name: 'poietica', states: ['OPEN'] })
  })

  test('合并被拒带出上游原话', async () => {
    const { client, calls } = clientWith(
      (call) => {
        if (call.method === 'PUT') return jsonResponse({ message: 'Pull Request is not mergeable' }, 405)
        return jsonResponse([])
      },
      async () => ({ token: 'tok', repository: REPO }),
    )
    const error = (await client.merge(3, 'merge').catch((cause: unknown) => cause)) as GithubError
    expect(error.code).toBe('merge_refused')
    expect(error.message).toBe('Pull Request is not mergeable')
    expect(error.status).toBe(405)
    expect(calls.map((call) => call.method)).toEqual(['PUT'])
    expect(calls[0]?.body).toEqual({ merge_method: 'merge' })
  })

  test('转草稿与可评审先取节点 id 再发对应 mutation', async () => {
    const queries: string[] = []
    const { client, calls } = clientWith(
      (call) => {
        const body = call.body as { readonly query?: string } | undefined
        const query = body?.query ?? ''
        queries.push(query)
        if (query.includes('{ id }')) return jsonResponse({ data: { repository: { pullRequest: { id: 'PR_1' } } } })
        return jsonResponse({ data: { convertPullRequestToDraft: { clientMutationId: null } } })
      },
      async () => ({ token: 'tok', repository: REPO }),
    )
    await client.setDraft(3, true)
    await client.setDraft(3, false)
    expect(calls).toHaveLength(4)
    expect(queries[0]).toContain('pullRequest(number: $number) { id }')
    expect(queries[1]).toContain('convertPullRequestToDraft')
    expect(queries[3]).toContain('markPullRequestReadyForReview')
  })
})
