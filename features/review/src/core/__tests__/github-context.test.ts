import { describe, expect, test } from 'bun:test'
import { createTestLogger } from '@poietica/test-kit'
import {
  type CommandRunner,
  createGithubContext,
  parseGithubRemote,
  passwordFromCredential,
  pickGithubRemote,
  systemTokenSource,
} from '../github-context'

const logger = createTestLogger()

describe('认远端', () => {
  test('github.com 的三种写法都认得，.git 与末尾斜杠可有可无', () => {
    const expected = { owner: 'xiaojianc916', name: 'poietica' }
    expect(parseGithubRemote('https://github.com/xiaojianc916/poietica.git')).toEqual(expected)
    expect(parseGithubRemote('https://github.com/xiaojianc916/poietica/')).toEqual(expected)
    expect(parseGithubRemote('https://user:tok@github.com/xiaojianc916/poietica')).toEqual(expected)
    expect(parseGithubRemote('git@github.com:xiaojianc916/poietica.git')).toEqual(expected)
    expect(parseGithubRemote('ssh://git@github.com/xiaojianc916/poietica.git')).toEqual(expected)
  })

  test('别的主机不认', () => {
    expect(parseGithubRemote('https://gitlab.com/a/b.git')).toBeNull()
    expect(parseGithubRemote('git@github.example.com:a/b.git')).toBeNull()
    expect(parseGithubRemote('D:\\repos\\b')).toBeNull()
  })

  test('origin 优先，其次 upstream，再其次第一个 GitHub 远端', () => {
    const verbose = [
      'fork\thttps://github.com/me/poietica.git (fetch)',
      'upstream\thttps://github.com/up/poietica.git (fetch)',
      'origin\thttps://gitlab.com/x/y.git (fetch)',
    ].join('\n')
    expect(pickGithubRemote(verbose)).toEqual({ owner: 'up', name: 'poietica' })
    expect(pickGithubRemote(`${verbose}\norigin2\tgit@github.com:o/r.git (fetch)`)?.owner).toBe('up')
    expect(pickGithubRemote('fork\thttps://github.com/me/p.git (fetch)')).toEqual({ owner: 'me', name: 'p' })
    expect(pickGithubRemote('')).toBeNull()
  })
})

describe('找凭据', () => {
  const noCommands: CommandRunner = async () => null

  test('环境变量最先', async () => {
    const source = systemTokenSource({ env: { GITHUB_TOKEN: ' env-tok ' }, command: noCommands })
    expect(await source()).toBe('env-tok')
  })

  test('其次 gh auth token，再其次 git credential fill（不弹窗）', async () => {
    const asked: string[] = []
    const command: CommandRunner = async (name, args, options) => {
      asked.push(`${name} ${args.join(' ')}`)
      if (name === 'gh') return { exitCode: 1, stdout: '' }
      expect(options?.input).toContain('host=github.com')
      return { exitCode: 0, stdout: 'protocol=https\nhost=github.com\nusername=me\npassword=gcm-tok\n' }
    }
    expect(await systemTokenSource({ env: {}, command })()).toBe('gcm-tok')
    expect(asked).toEqual(['gh auth token --hostname github.com', 'git credential fill'])

    const gh: CommandRunner = async (name) => (name === 'gh' ? { exitCode: 0, stdout: 'gh-tok\n' } : null)
    expect(await systemTokenSource({ env: {}, command: gh })()).toBe('gh-tok')
  })

  test('哪里都没有 → null', async () => {
    expect(await systemTokenSource({ env: {}, command: noCommands })()).toBeNull()
    expect(passwordFromCredential('username=me\n')).toBeNull()
  })
})

describe('访问上下文', () => {
  const REMOTES = 'origin\tgit@github.com:xiaojianc916/poietica.git (fetch)\n'

  test('令牌与远端各取一次并缓存；refreshToken 重新取令牌', async () => {
    let tokenCalls = 0
    const tokens = ['first', 'second']
    let remoteCalls = 0
    let now = 1000
    const context = createGithubContext({
      tokens: async () => tokens[tokenCalls++] ?? null,
      remotes: async () => {
        remoteCalls += 1
        return REMOTES
      },
      logger,
      now: () => now,
    })
    expect(await context.access('D:\\ws', false)).toEqual({
      token: 'first',
      repository: {
        owner: 'xiaojianc916',
        name: 'poietica',
        fullName: 'xiaojianc916/poietica',
        url: 'https://github.com/xiaojianc916/poietica',
      },
    })
    expect(await context.access('D:\\ws', false)).toEqual({
      token: 'first',
      repository: {
        owner: 'xiaojianc916',
        name: 'poietica',
        fullName: 'xiaojianc916/poietica',
        url: 'https://github.com/xiaojianc916/poietica',
      },
    })
    expect(tokenCalls).toBe(1)
    expect(remoteCalls).toBe(1)

    const refreshed = await context.access('D:\\ws', true)
    expect(refreshed.token).toBe('second')
    expect(tokenCalls).toBe(2)
    expect(remoteCalls).toBe(1)

    now = 1000 + 16_000
    await context.access('D:\\ws', false)
    expect(remoteCalls).toBe(2)
  })

  test('没凭据时每次都重试；没有 GitHub 远端时 repository 为 null', async () => {
    let tokenCalls = 0
    const context = createGithubContext({
      tokens: async () => {
        tokenCalls += 1
        return null
      },
      remotes: async () => 'origin\thttps://gitlab.com/a/b.git (fetch)\n',
      logger,
    })
    expect(await context.access('D:\\ws', false)).toEqual({ token: null, repository: null })
    expect(await context.access('D:\\ws', false)).toEqual({ token: null, repository: null })
    expect(tokenCalls).toBe(2)
  })
})
