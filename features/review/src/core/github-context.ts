import type { Logger } from '@poietica/foundation'
import { run, which } from '@poietica/process-kit'
import type { GithubRepository } from '../contract/entities'

const REPOSITORY_TTL_MS = 15_000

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

export interface GithubAccess {
  readonly token: string | null
  readonly repository: GithubRepository | null
}

export interface GithubContextDeps {
  readonly tokens?: TokenSource
  readonly remotes: (cwd: string) => Promise<string>
  readonly logger: Logger
  readonly now?: () => number
}

export interface GithubContext {
  access(cwd: string, refreshToken: boolean): Promise<GithubAccess>
}

export function createGithubContext(d: GithubContextDeps): GithubContext {
  const tokens = d.tokens ?? systemTokenSource()
  const now = d.now ?? Date.now
  const repositories = new Map<string, { readonly at: number; readonly value: Promise<GithubRepository | null> }>()
  let cached: Promise<string | null> | null = null

  const token = (): Promise<string | null> => {
    cached ??= tokens().catch(() => null)
    return cached
  }

  const repositoryOf = (cwd: string): Promise<GithubRepository | null> => {
    const hit = repositories.get(cwd)
    if (hit !== undefined && now() - hit.at < REPOSITORY_TTL_MS) {
      return hit.value
    }
    const value = d
      .remotes(cwd)
      .catch(() => '')
      .then((output) => {
        const picked = pickGithubRemote(output)
        if (picked === null) {
          d.logger.debug('repository is not on GitHub', { cwd })
          return null
        }
        const fullName = `${picked.owner}/${picked.name}`
        return { owner: picked.owner, name: picked.name, fullName, url: `https://github.com/${fullName}` }
      })
    repositories.set(cwd, { at: now(), value })
    return value
  }

  return {
    async access(cwd, refreshToken) {
      if (refreshToken) cached = null
      const value = await token()
      if (value === null) cached = null
      const repository = await repositoryOf(cwd)
      return { token: value, repository }
    },
  }
}
