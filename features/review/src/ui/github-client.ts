import {
  type GithubCommentView,
  type GithubIssueSummaryView,
  type GithubIssueView,
  type GithubMergeMethodView,
  type GithubPullSummaryView,
  type GithubPullView,
  type GithubRepositoryView,
  ISSUE_LIST_QUERY,
  ISSUE_ONE_QUERY,
  mergeTimeline,
  PULL_DRAFT_MUTATION,
  PULL_LIST_QUERY,
  PULL_NODE_ID_QUERY,
  PULL_ONE_QUERY,
  PULL_READY_MUTATION,
  type RawComment,
  type RawIssueNode,
  type RawPullNode,
  toComment,
  toIssue,
  toIssueSummary,
  toPull,
  toSummary,
} from './github-model'

export interface GithubAccess {
  readonly token: string | null
  readonly repository: GithubRepositoryView | null
}

export type GithubAccessFn = (refreshToken: boolean) => Promise<GithubAccess>

export type GithubErrorCode =
  'github_unavailable' | 'github_failed' | 'pull_request_missing' | 'issue_missing' | 'merge_refused'

export class GithubError extends Error {
  override readonly name = 'GithubError'
  readonly code: GithubErrorCode
  readonly status: number | null

  constructor(code: GithubErrorCode, message: string, status: number | null = null) {
    super(message)
    this.code = code
    this.status = status
  }
}

export type GithubFetchFn = (url: string, init: RequestInit) => Promise<Response>

export interface GithubClientOptions {
  readonly access: GithubAccessFn
  readonly fetch?: GithubFetchFn
}

const API = 'https://api.github.com'
const TIMEOUT_MS = 30_000

interface ErrorWithCode {
  readonly code?: unknown
  readonly resource?: unknown
}

function denialOf(cause: unknown): string | null {
  if (cause === null || typeof cause !== 'object') return null
  const code = (cause as ErrorWithCode).code
  if (code !== 'ERR_ACCESS_DENIED') return null
  return String((cause as ErrorWithCode).resource ?? '')
}

function nameOf(cause: unknown): string | null {
  if (cause === null || typeof cause !== 'object') return null
  const name = (cause as { readonly name?: unknown }).name
  return typeof name === 'string' ? name : null
}

function transferErrorOf(cause: unknown, timedOut: boolean): GithubError {
  const denied = denialOf(cause)
  if (denied !== null) {
    return new GithubError(
      'github_failed',
      `访问 GitHub 未被允许：${denied}（请在 nsh.json 的 capabilities.network 中授权）`,
    )
  }
  if (timedOut) return new GithubError('github_failed', '连接 GitHub 超时')
  return new GithubError('github_failed', '连不上 GitHub，请检查网络或代理')
}

async function responseMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { readonly message?: unknown }
    if (typeof body.message === 'string' && body.message !== '') return body.message
  } catch {}
  return `GitHub 回了 HTTP ${String(response.status)}`
}

function repositoryPath(repository: GithubRepositoryView): string {
  return `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`
}

export class GithubClient {
  readonly #accessFn: GithubAccessFn
  readonly #fetch: GithubFetchFn
  #context: Promise<GithubAccess> | null = null

  constructor(options: GithubClientOptions) {
    this.#accessFn = options.access
    this.#fetch = options.fetch ?? fetch
  }

  #access(refreshToken: boolean): Promise<GithubAccess> {
    if (refreshToken) this.#context = null
    const existing = this.#context
    if (existing !== null) return existing
    let tracked: Promise<GithubAccess> | null = null
    tracked = this.#accessFn(refreshToken).catch((error: unknown) => {
      if (tracked !== null && this.#context === tracked) this.#context = null
      throw error
    })
    this.#context = tracked
    return tracked
  }

  async repository(): Promise<GithubRepositoryView | null> {
    return (await this.#access(false)).repository
  }

  async #requireRepository(): Promise<GithubRepositoryView> {
    const repository = (await this.#access(false)).repository
    if (repository === null) {
      throw new GithubError('github_unavailable', '这个工作区的远端不在 GitHub 上')
    }
    return repository
  }

  async #send(
    method: string,
    path: string,
    body: unknown,
    signal: AbortSignal | undefined,
    retried: boolean,
  ): Promise<Response> {
    const access = await this.#access(false)
    if (access.token === null) {
      this.#context = null
      throw new GithubError(
        'github_unavailable',
        '没找到 GitHub 凭据：设置 GITHUB_TOKEN，或运行 gh auth login 后回到这一页',
      )
    }
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const requestSignal = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
    const hasBody = body !== undefined
    let response: Response
    try {
      response = await this.#fetch(`${API}${path}`, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${access.token}`,
          'user-agent': 'poietica',
          'x-github-api-version': '2022-11-28',
          ...(hasBody ? { 'content-type': 'application/json' } : {}),
        },
        ...(hasBody ? { body: JSON.stringify(body) } : {}),
        signal: requestSignal,
      })
    } catch (cause) {
      if (signal?.aborted === true) throw cause
      throw transferErrorOf(cause, timeout.aborted || nameOf(cause) === 'TimeoutError')
    }
    if (response.status === 401) {
      if (retried) {
        throw new GithubError(
          'github_unavailable',
          'GitHub 凭据已失效：重新运行 gh auth login 或更新 GITHUB_TOKEN',
          401,
        )
      }
      await this.#access(true)
      return await this.#send(method, path, body, signal, true)
    }
    if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
      throw new GithubError('github_failed', '触发了 GitHub 的请求限额，稍后再试', 403)
    }
    return response
  }

  async #rest<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await this.#send(method, path, body, signal, false)
    if (!response.ok) {
      const message = await responseMessage(response)
      throw new GithubError('github_failed', message, response.status)
    }
    if (response.status === 204) return undefined as T
    try {
      return (await response.json()) as T
    } catch {
      throw new GithubError('github_failed', 'GitHub 返回的不是 JSON', response.status)
    }
  }

  async #graphql<T>(query: string, variables: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<T> {
    const response = await this.#send('POST', '/graphql', { query, variables }, signal, false)
    if (!response.ok) {
      const message = await responseMessage(response)
      throw new GithubError('github_failed', message, response.status)
    }
    let parsed: { readonly data?: T | null; readonly errors?: readonly { readonly message?: string }[] }
    try {
      parsed = (await response.json()) as typeof parsed
    } catch {
      throw new GithubError('github_failed', 'GitHub 返回的不是 JSON', response.status)
    }
    const firstError = parsed.errors?.[0]?.message
    if (firstError?.toLowerCase().includes('could not resolve to a pullrequest')) {
      throw new GithubError('pull_request_missing', '这个 pull request 已经不在了')
    }
    if (parsed.data === undefined || parsed.data === null) {
      const message = firstError ?? 'GitHub 请求失败'
      throw new GithubError('github_failed', message)
    }
    return parsed.data
  }

  async pullRequests(signal?: AbortSignal): Promise<readonly GithubPullSummaryView[]> {
    const repository = await this.#requireRepository()
    const data = await this.#graphql<{
      readonly repository?: { readonly pullRequests?: { readonly nodes?: readonly RawPullNode[] } }
    }>(PULL_LIST_QUERY, { owner: repository.owner, name: repository.name, states: ['OPEN'] }, signal)
    return (data.repository?.pullRequests?.nodes ?? []).map(toSummary)
  }

  async issues(signal?: AbortSignal): Promise<readonly GithubIssueSummaryView[]> {
    const repository = await this.#requireRepository()
    const data = await this.#graphql<{
      readonly repository?: { readonly issues?: { readonly nodes?: readonly RawIssueNode[] } }
    }>(ISSUE_LIST_QUERY, { owner: repository.owner, name: repository.name, states: ['OPEN'] }, signal)
    const nodes = (data.repository?.issues?.nodes ?? []).filter((node) => node.__typename !== 'PullRequest')
    return nodes.map(toIssueSummary)
  }

  async pullRequest(number: number, signal?: AbortSignal): Promise<GithubPullView> {
    const repository = await this.#requireRepository()
    const data = await this.#graphql<{ readonly repository?: { readonly pullRequest?: RawPullNode | null } }>(
      PULL_ONE_QUERY,
      { owner: repository.owner, name: repository.name, number },
      signal,
    )
    const node = data.repository?.pullRequest
    if (node === undefined || node === null) {
      throw new GithubError('pull_request_missing', `这个仓库里没有 #${String(number)}`)
    }
    return toPull(node)
  }

  async issue(number: number, signal?: AbortSignal): Promise<GithubIssueView> {
    const repository = await this.#requireRepository()
    const data = await this.#graphql<{ readonly repository?: { readonly issue?: RawIssueNode | null } }>(
      ISSUE_ONE_QUERY,
      { owner: repository.owner, name: repository.name, number },
      signal,
    )
    const node = data.repository?.issue
    if (node === undefined || node === null) {
      throw new GithubError('issue_missing', `这个仓库里没有 #${String(number)}`)
    }
    return toIssue(node)
  }

  async issueComments(number: number, signal?: AbortSignal): Promise<readonly GithubCommentView[]> {
    const repository = await this.#requireRepository()
    const comments = await this.#rest<readonly RawComment[]>(
      'GET',
      `${repositoryPath(repository)}/issues/${String(number)}/comments?per_page=100`,
      undefined,
      signal,
    )
    return comments.map((raw) => toComment(raw, 'comment'))
  }

  async comments(number: number, signal?: AbortSignal): Promise<readonly GithubCommentView[]> {
    const repository = await this.#requireRepository()
    const base = repositoryPath(repository)
    const [comments, reviews] = await Promise.all([
      this.#rest<readonly RawComment[]>(
        'GET',
        `${base}/issues/${String(number)}/comments?per_page=100`,
        undefined,
        signal,
      ),
      this.#rest<readonly RawComment[]>(
        'GET',
        `${base}/pulls/${String(number)}/reviews?per_page=100`,
        undefined,
        signal,
      ),
    ])
    return mergeTimeline(
      comments.map((raw) => toComment(raw, 'comment')),
      reviews.map((raw) => toComment(raw, 'review')),
    )
  }

  async comment(number: number, body: string, signal?: AbortSignal): Promise<GithubCommentView> {
    const repository = await this.#requireRepository()
    const created = await this.#rest<RawComment>(
      'POST',
      `${repositoryPath(repository)}/issues/${String(number)}/comments`,
      { body },
      signal,
    )
    return toComment(created, 'comment')
  }

  async setDraft(number: number, draft: boolean, signal?: AbortSignal): Promise<void> {
    const repository = await this.#requireRepository()
    const data = await this.#graphql<{
      readonly repository?: { readonly pullRequest?: { readonly id?: string } | null }
    }>(PULL_NODE_ID_QUERY, { owner: repository.owner, name: repository.name, number }, signal)
    const id = data.repository?.pullRequest?.id
    if (id === undefined) {
      throw new GithubError('pull_request_missing', `这个仓库里没有 #${String(number)}`)
    }
    await this.#graphql(draft ? PULL_DRAFT_MUTATION : PULL_READY_MUTATION, { id }, signal)
  }

  async merge(number: number, method: GithubMergeMethodView, signal?: AbortSignal): Promise<void> {
    const repository = await this.#requireRepository()
    try {
      await this.#rest(
        'PUT',
        `${repositoryPath(repository)}/pulls/${String(number)}/merge`,
        { merge_method: method },
        signal,
      )
    } catch (cause) {
      if (cause instanceof GithubError && (cause.status === 405 || cause.status === 409 || cause.status === 422)) {
        throw new GithubError('merge_refused', cause.message || 'GitHub 拒绝这次合并', cause.status)
      }
      throw cause
    }
  }
}
