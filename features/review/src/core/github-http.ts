import { AppError } from '@poietica/foundation'
import { run, which } from '@poietica/process-kit'
import { reviewErrors } from '../contract'

export const GITHUB_API = 'https://api.github.com'

const REQUEST_TIMEOUT_MS = 30_000

export type GithubFetch = (url: string, init: RequestInit) => Promise<Response>

export type TokenSource = () => Promise<string | null>

export type CommandRunner = (
  command: string,
  args: readonly string[],
  options?: { readonly input?: string },
) => Promise<{ readonly exitCode: number; readonly stdout: string } | null>

const systemCommand: CommandRunner = async (command, args, options) => {
  const found = await which(command).catch(() => null)
  if (found === null) {
    return null
  }
  try {
    const result = await run(found, [...args], {
      timeoutMs: 10_000,
      okExitCodes: [0, 1, 2, 128],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
      ...(options?.input === undefined ? {} : { input: options.input }),
    })
    return { exitCode: result.exitCode, stdout: result.stdout }
  } catch {
    return null
  }
}

export function passwordFromCredential(stdout: string): string | null {
  for (const line of stdout.split(/\r?\n/u)) {
    if (line.startsWith('password=')) {
      const value = line.slice('password='.length).trim()
      return value === '' ? null : value
    }
  }
  return null
}

export function systemTokenSource(
  options: { readonly env?: Readonly<Record<string, string | undefined>>; readonly command?: CommandRunner } = {},
): TokenSource {
  const env = options.env ?? process.env
  const command = options.command ?? systemCommand
  return async () => {
    for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) {
      const value = env[name]?.trim()
      if (value !== undefined && value !== '') {
        return value
      }
    }
    const gh = await command('gh', ['auth', 'token', '--hostname', 'github.com'])
    const fromGh = gh?.exitCode === 0 ? gh.stdout.trim() : ''
    if (fromGh !== '') {
      return fromGh
    }
    const git = await command('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n' })
    return git?.exitCode === 0 ? passwordFromCredential(git.stdout) : null
  }
}

export interface GithubClient {
  token(): Promise<string | null>
  rest<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown): Promise<T>
  graphql<T>(query: string, variables: Readonly<Record<string, unknown>>): Promise<T>
}

export interface GithubClientDeps {
  readonly fetch?: GithubFetch
  readonly tokens?: TokenSource
}

function noCredentials(): AppError {
  return new AppError(
    reviewErrors.github_unavailable,
    '没找到 GitHub 凭据：设置 GITHUB_TOKEN，或运行 gh auth login 后回到这一页',
  )
}

async function messageOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { readonly message?: string }
    if (typeof body.message === 'string' && body.message !== '') {
      return body.message
    }
  } catch {}
  return `GitHub 回了 HTTP ${String(response.status)}`
}

async function sendOnce(
  send: GithubFetch,
  method: string,
  url: string,
  body: unknown,
  current: string,
): Promise<Response> {
  const hasBody = body !== undefined
  try {
    return await send(url, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${current}`,
        'user-agent': 'poietica',
        'x-github-api-version': '2022-11-28',
        ...(hasBody ? { 'content-type': 'application/json' } : {}),
      },
      ...(hasBody ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (cause) {
    const timedOut = cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')
    throw new AppError(reviewErrors.github_failed, timedOut ? '连接 GitHub 超时' : '连不上 GitHub，请检查网络或代理', {
      cause: String(cause),
    })
  }
}

export function createGithubClient(d: GithubClientDeps = {}): GithubClient {
  const send = d.fetch ?? ((url, init) => fetch(url, init))
  const tokens = d.tokens ?? systemTokenSource()
  let cached: Promise<string | null> | null = null

  const token = (): Promise<string | null> => {
    cached ??= tokens().catch(() => null)
    return cached
  }

  async function request(method: string, url: string, body: unknown, retried = false): Promise<Response> {
    const current = await token()
    if (current === null) {
      cached = null
      throw noCredentials()
    }
    const response = await sendOnce(send, method, url, body, current)
    if (response.status === 401) {
      cached = null
      if (!retried) {
        return request(method, url, body, true)
      }
      throw new AppError(
        reviewErrors.github_unavailable,
        'GitHub 凭据已失效：重新运行 gh auth login 或更新 GITHUB_TOKEN',
      )
    }
    if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
      throw new AppError(reviewErrors.github_failed, '触发了 GitHub 的请求限额，稍后再试')
    }
    return response
  }

  return {
    token,

    async rest<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown): Promise<T> {
      const response = await request(method, `${GITHUB_API}${path}`, body)
      if (!response.ok) {
        const message = await messageOf(response)
        throw new AppError(reviewErrors.github_failed, message, { status: response.status, stderr: message })
      }
      if (response.status === 204) {
        return undefined as T
      }
      try {
        return (await response.json()) as T
      } catch (cause) {
        throw new AppError(reviewErrors.github_failed, 'GitHub 返回的不是 JSON', { cause: String(cause) })
      }
    },

    async graphql<T>(query: string, variables: Readonly<Record<string, unknown>>): Promise<T> {
      const response = await request('POST', `${GITHUB_API}/graphql`, { query, variables })
      if (!response.ok) {
        const message = await messageOf(response)
        throw new AppError(reviewErrors.github_failed, message, { status: response.status, stderr: message })
      }
      let parsed: { readonly data?: T | null; readonly errors?: readonly { readonly message?: string }[] }
      try {
        parsed = (await response.json()) as typeof parsed
      } catch (cause) {
        throw new AppError(reviewErrors.github_failed, 'GitHub 返回的不是 JSON', { cause: String(cause) })
      }
      const firstError = parsed.errors?.[0]?.message
      if (firstError !== undefined && /Could not resolve to a PullRequest/u.test(firstError)) {
        throw new AppError(reviewErrors.pull_request_missing, '这个 pull request 已经不在了', { stderr: firstError })
      }
      if (parsed.data === undefined || parsed.data === null) {
        const message = firstError ?? 'GitHub 请求失败'
        throw new AppError(reviewErrors.github_failed, message, { stderr: message })
      }
      return parsed.data
    },
  }
}

export interface RemoteRepository {
  readonly owner: string
  readonly name: string
}

export function parseGithubRemote(url: string): RemoteRepository | null {
  const trimmed = url.trim()
  const match =
    /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|git:\/\/|(?:[^@/]+@))?(?:www\.)?github\.com[:/]([^/\s]+?)\/([^/\s]+?)(?:\.git)?\/?$/iu.exec(
      trimmed,
    )
  if (match === null) {
    return null
  }
  const owner = match[1] ?? ''
  const name = match[2] ?? ''
  return owner === '' || name === '' ? null : { owner, name }
}

export function pickGithubRemote(remoteVerbose: string): RemoteRepository | null {
  const found = new Map<string, RemoteRepository>()
  for (const line of remoteVerbose.split(/\r?\n/u)) {
    const [remote, url] = line.trim().split(/\s+/u)
    if (remote === undefined || url === undefined || found.has(remote)) {
      continue
    }
    const parsed = parseGithubRemote(url)
    if (parsed !== null) {
      found.set(remote, parsed)
    }
  }
  return found.get('origin') ?? found.get('upstream') ?? found.values().next().value ?? null
}
