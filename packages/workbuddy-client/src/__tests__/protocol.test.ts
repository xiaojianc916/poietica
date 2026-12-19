import { beforeEach, describe, expect, test } from 'bun:test'
import type { ChatMessage, ContentPart } from '../plugin/types'
import { _internal } from '../plugin/workbuddy'

const SITE = _internal.SITES.workbuddy!
const AI = _internal.SITES['workbuddy-ai']!

beforeEach(() => {
  _internal.resetState()
})

describe('WorkBuddy 协议补齐（0.2.53–0.2.76）', () => {
  test('不支持的 content part 在发往 Chat Completions 前规范化（0.2.73）', () => {
    const data = Buffer.from('hello world').toString('base64')
    const messages: ChatMessage[] = [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look' },
          { type: 'file', file: { filename: 'a.txt', file_data: `data:text/plain;base64,${data}` } },
          { type: 'input_audio', input_audio: { format: 'wav', data: 'AAAA' } },
          { type: 'image_url', image_url: { url: 'https://example.test/a.png' } },
        ],
      },
    ]
    expect(_internal.normalizeParts(messages)).toBe(true)
    const parts = messages[0]?.content as ContentPart[]
    expect(parts[0]).toEqual({ type: 'text', text: 'look' })
    expect(parts[1]).toEqual({ type: 'text', text: '[file: a.txt]\nhello world' })
    expect(parts[2]).toEqual({ type: 'text', text: '[attachment: audio, wav, 3 B]' })
    expect(parts[3]).toEqual({ type: 'image_url', image_url: { url: 'https://example.test/a.png' } })

    const plain: ChatMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]
    expect(_internal.normalizeParts(plain)).toBe(false)
    expect(_internal.normalizeParts(plain)).toBe(false)
  })

  test('聊天头带 X-Private-Data；custom 模型去掉它和 X-Agent-Intent（0.2.67 / 0.2.68）', () => {
    const normal = new Headers({ 'X-Agent-Intent': 'craft' })
    _internal.chatHeaders(SITE, normal, 'glm-5.3')
    expect(normal.get('X-Private-Data')).toBe('true')
    expect(normal.get('X-Agent-Intent')).toBe('craft')
    expect(normal.get('X-Stainless-Package-Version')).toBe('7.39.0')

    const custom = new Headers({ 'X-Agent-Intent': 'craft', 'X-Private-Data': 'false' })
    _internal.chatHeaders(SITE, custom, 'custom:mine|mine')
    expect(custom.get('X-Private-Data')).toBeNull()
    expect(custom.get('X-Agent-Intent')).toBeNull()
  })

  test('桌面端版本与图片能力对齐 0.2.58 / 0.2.60 / 0.2.66 / 0.2.72 / 0.2.76', () => {
    expect(_internal.appOf(SITE)).toBe('5.13.1')
    expect(_internal.appOf(AI)).toBe('5.12.5')
    expect(_internal.cliOf(SITE)).toBe('2.185.0')
    expect(_internal.cliOf(AI)).toBe('2.181.0')
    expect(_internal.textOnly(AI, 'glm-5.4')).toBe(false)
    expect(_internal.textOnly(AI, 'glm-5.3-flash')).toBe(false)
    expect(_internal.textOnly(AI, 'glm-5.3')).toBe(true)
    expect(_internal.textOnly(AI, 'glm-5.2')).toBe(true)
    expect(_internal.checkinAgent(AI, 'windows')).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) WorkBuddyAI/5.12.5 workbuddy-ai/5.12.5 Chrome/138.0.7204.251 Electron/37.10.3 Safari/537.36',
    )
    expect(_internal.checkinAgent(SITE, 'windows')).toBe('')
  })

  test('DeepSeek 的收尾标签残片被丢掉，纯残片回复结束为截断错误（0.2.69）', async () => {
    const two = `</\uff5cDSML\uff5c invoke>\n</\uff5cDSML\uff5c calls>`
    const frameJson = (content: string): string =>
      JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] })
    const only = await _internal.undsml(
      new Response(frameJson(two), { headers: { 'content-type': 'application/json' } }),
      AI,
    )
    expect(only.status).toBe(502)
    const onlyBody = (await only.json()) as { error?: { status?: number; message?: string } }
    expect(onlyBody.error?.status).toBe(502)
    expect(onlyBody.error?.message).toContain('cut short')

    const nl = String.fromCharCode(10)
    const mixed = await _internal.undsml(
      new Response(frameJson(`Let me look.${nl}${two}${nl}Done.`), {
        headers: { 'content-type': 'application/json' },
      }),
      AI,
    )
    expect(mixed.status).toBe(200)
    const mixedBody = (await mixed.json()) as { choices?: { message?: { content?: string } }[] }
    expect(mixedBody.choices?.[0]?.message?.content).toBe(`Let me look.${nl}Done.`)
  })

  test('模型下线：识别 11166 并化作 model_not_found 答复（0.2.61）', async () => {
    const msg = 'model [gemini-4-hydrogen] is offline since 2026-12-03 (replacement: gemini-3.5-flash)'
    const text = JSON.stringify({ code: 11166, msg })
    const off = _internal.offlineSaid(text, 'gemini-4-hydrogen')
    expect(off).toMatchObject({
      id: 'gemini-4-hydrogen',
      since: '2026-12-03',
      replacement: 'gemini-3.5-flash',
    })
    const res = new Response(text, { status: 400, headers: { 'content-type': 'application/json' } })
    const answer = _internal.offlineAnswer(AI, res, text, off!, [{ id: 'gemini-3.5-flash' }])
    expect(answer.status).toBe(400)
    const body = (await answer.json()) as {
      code?: number
      error?: { code?: string; message?: string; type?: string }
    }
    expect(body.code).toBe(11166)
    expect(body.error?.code).toBe('model_not_found')
    expect(body.error?.message).toContain('pick it instead')
    expect(_internal.offlineHas(AI.id, 'gemini-4-hydrogen')).toBe(false)
  })

  test('学到的状态跨插件实例保留：salt、提示词教训、离线模型与失效标记（0.2.55 / 0.2.61 / 0.2.72）', () => {
    let stored: string | null = null
    const backend = {
      load: () => stored,
      save: (json: string) => {
        stored = json
      },
    }
    try {
      _internal.resetState()
      _internal.configureState(backend)
      const first = _internal.idFor('conversation', 'conv-1')
      _internal.learnedAdd(SITE.id, 'moved', 'digest-1')
      _internal.keepOffline(SITE.id, 'model-gone')
      _internal.keepInvalid(
        SITE.id,
        { type: 'oauth', access: 'a', refresh: 'r', uid: 'u', enterpriseId: '' },
        'refresh token revoked',
      )
      _internal.configureState(backend)
      expect(_internal.idFor('conversation', 'conv-1')).toBe(first)
      expect(_internal.learnedHas(SITE.id, 'moved', 'digest-1')).toBe(true)
      expect(_internal.offlineHas(SITE.id, 'model-gone')).toBe(true)
      expect(
        _internal.invalidAt(SITE.id, { type: 'oauth', access: 'a', refresh: 'r', uid: 'u', enterpriseId: '' }),
      ).toMatchObject({ reason: 'refresh token revoked' })
    } finally {
      _internal.resetState()
    }
  })

  test('模型目录包含配置里的 custom: 模型与企业控制台模型（0.2.28 / 0.2.74）', async () => {
    const real = globalThis.fetch
    const seen: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      seen.push(url.pathname)
      if (url.pathname === '/v3/config') {
        return Response.json({
          code: 0,
          data: {
            agents: [{ name: 'cli', models: ['glm-5.3'] }],
            models: [
              { id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 1000000 },
              { id: 'custom:team|Team', name: 'Team', maxInputTokens: 200000 },
            ],
          },
        })
      }
      if (url.pathname === '/console/enterprises/ent-1/config/models') {
        return Response.json({
          code: 0,
          data: [{ id: 'custom:console|Console', name: 'Console', maxInputTokens: 128000 }],
        })
      }
      return Response.json({ code: 0, data: {} })
    }) as typeof fetch
    try {
      const auth = {
        type: 'oauth',
        access: 'a',
        refresh: 'r',
        expires: Date.now() + 3_600_000,
        uid: 'u',
        enterpriseId: 'ent-1',
      }
      const models = await _internal.liveModels(AI, auth)
      expect(models.map((m) => m.id)).toEqual(['glm-5.3', 'custom:team|Team', 'custom:console|Console'])
      expect(seen).toContain('/console/enterprises/ent-1/config/models')
    } finally {
      globalThis.fetch = real
    }
  })

  test('撤销登录在进程内被记住，不再花刷新令牌（0.2.65 / 0.2.72 / 0.2.74）', () => {
    const auth = {
      type: 'oauth',
      access: 'a1',
      refresh: 'r1',
      uid: 'u1',
      enterpriseId: '',
      expires: Date.now() + 3_600_000,
    }
    const err = Object.assign(new _internal.WBError('refresh token revoked', 12153, 401, 'refresh token revoked'), {
      status: 401,
      code: 12153,
    })
    expect(_internal.signInGone(err)).toBe(true)
    expect(_internal.refusedSignIn(SITE, auth)).toBeUndefined()
    _internal.refusedOnce(SITE, auth, err)
    const why = _internal.refusedSignIn(SITE, auth)
    expect(why).toContain('it refused the refresh token too')
    expect(why).toContain('not sent to WorkBuddy')
    expect(_internal.invalidAt(SITE.id, auth)).toBeDefined()
    expect(_internal.learnedHas(SITE.id, 'moved', 'x')).toBe(false)
    _internal.learnedAdd(SITE.id, 'moved', 'x')
    expect(_internal.learnedHas(SITE.id, 'moved', 'x')).toBe(true)
    _internal.keepOffline(SITE.id, 'old-model')
    expect(_internal.offlineHas(SITE.id, 'old-model')).toBe(true)
    _internal.dropOffline(SITE.id, 'old-model')
    expect(_internal.offlineHas(SITE.id, 'old-model')).toBe(false)
  })
})
