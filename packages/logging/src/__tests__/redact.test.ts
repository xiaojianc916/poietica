import { describe, expect, test } from 'bun:test'
import os from 'node:os'
import path from 'node:path'
import { redactSecrets } from '../redact'

describe('redactSecrets', () => {
  test('凭据键的字符串值全部变为 [redacted]', () => {
    expect(redactSecrets({ apiKey: 'sk-1', api_key: 'x', authorization: 'Bearer y', key: 'z' })).toEqual({
      apiKey: '[redacted]',
      api_key: '[redacted]',
      authorization: '[redacted]',
      key: '[redacted]',
    })
  })

  test('非凭据键与数值字段原样保留', () => {
    expect(redactSecrets({ keys: ['A', 'B'], inputTokens: 12, tokens: 3 })).toEqual({
      keys: ['A', 'B'],
      inputTokens: 12,
      tokens: 3,
    })
  })

  test('嵌套对象与数组中的 password 被脱敏', () => {
    expect(redactSecrets({ nested: { password: 'p' }, list: [{ password: 'q' }] })).toEqual({
      nested: { password: '[redacted]' },
      list: [{ password: '[redacted]' }],
    })
  })

  test('循环引用替换为 [circular]', () => {
    const input: Record<string, unknown> = { name: 'n' }
    input.self = input
    const out = redactSecrets(input) as Record<string, unknown>
    expect(out.name).toBe('n')
    expect(out.self).toBe('[circular]')
  })

  test('Error 转成 {name, message, stack}', () => {
    const out = redactSecrets(new Error('m')) as Record<string, unknown>
    expect(out.name).toBe('Error')
    expect(out.message).toBe('m')
    expect(typeof out.stack).toBe('string')
  })

  test('9000 字符的字符串被截断并带 [truncated 808]', () => {
    const out = redactSecrets('x'.repeat(9000)) as string
    expect(out.length).toBeLessThan(9000)
    expect(out.endsWith('[truncated 808]')).toBe(true)
  })

  test('输入对象未被修改', () => {
    const input = { apiKey: 'sk-1', nested: { password: 'p', list: ['a'] } }
    const snapshot = structuredClone(input)
    redactSecrets(input)
    expect(input).toEqual(snapshot)
  })

  test('Error 保留 code / type / context / cause 链，cause 里的凭据也被脱敏', () => {
    const cause = Object.assign(new Error('provider is missing an API key'), {
      code: 'provider_not_configured',
      context: { providerId: 'openai', apiKey: 'sk-secret' },
    })
    const error = Object.assign(new Error('Turn failed'), {
      code: 'UNKNOWN_ERROR',
      type: 'unknown_error',
      cause,
    })
    const out = redactSecrets({ error }) as {
      error: {
        code: string
        type: string
        cause: { code: string; message: string; context: { providerId: string; apiKey: string } }
      }
    }
    expect(out.error.code).toBe('UNKNOWN_ERROR')
    expect(out.error.type).toBe('unknown_error')
    expect(out.error.cause.code).toBe('provider_not_configured')
    expect(out.error.cause.message).toBe('provider is missing an API key')
    expect(out.error.cause.context.providerId).toBe('openai')
    expect(out.error.cause.context.apiKey).toBe('[redacted]')
  })

  test('URL 类字段只留 origin，userinfo/路径/查询串都不落日志；内网地址整段换掉', () => {
    const out = redactSecrets({
      url: `https://user:${'hunter2'}@api.example.com/v1/chat?token=abc&x=1`,
      endpoint: 'http://127.0.0.1:1234/p/secret/v1',
    }) as { url: string; endpoint: string }
    expect(out.url).toBe('https://api.example.com')
    expect(out.endpoint).toBe('[redacted-url]')
  })

  test('非 web 协议的地址整段换掉（不回显用户文件路径）', () => {
    expect(redactSecrets({ url: 'file:///C:/Users/someone/secret.txt' })).toEqual({
      url: '[redacted-url]',
    })
  })

  test('回环 / 私网地址整段换掉', () => {
    expect(
      redactSecrets({
        relay: 'ws://localhost:9222/devtools',
        lan: 'http://192.168.1.10:8080/api',
        loop: 'http://[::1]:1234/x',
      }),
    ).toEqual({ relay: '[redacted-url]', lan: '[redacted-url]', loop: '[redacted-url]' })
  })

  test('任意字符串里的 URL 也缩到 origin；查询串里的敏感参数换值', () => {
    const out = redactSecrets({
      message: 'failed https://api.example.com/v1/chat?token=abc, and ?key=xyz&x=1',
    }) as { message: string }
    expect(out.message).toBe('failed https://api.example.com, and ?key=[redacted]&x=1')
  })

  test('Bearer 与常见 API key / JWT 形状在正文里也被替换', () => {
    const out = redactSecrets({
      a: 'Authorization: Bearer abcdefghijklmnop',
      b: 'sk-test-abcdefghij',
      c: `${'eyJ'}${'abcdefghij'}.${'klmnopqrst'}.${'uvwxyzabcd'}`,
    }) as { a: string; b: string; c: string }
    expect(out.a).toBe('Authorization: Bearer [redacted]')
    expect(out.b).toBe('[redacted]')
    expect(out.c).toBe('[redacted]')
  })

  test('用户主目录替换为 ~', () => {
    const file = path.join(os.homedir(), 'project', 'a.ts')
    expect(redactSecrets({ file })).toEqual({ file: path.join('~', 'project', 'a.ts') })
  })

  test('signature / client_secret / refresh_token 等新键也脱敏', () => {
    expect(
      redactSecrets({
        signature: 'sig',
        client_secret: 'cs',
        refresh_token: 'rt',
        set_cookie: 'c',
        proxy_authorization: 'pa',
      }),
    ).toEqual({
      signature: '[redacted]',
      client_secret: '[redacted]',
      refresh_token: '[redacted]',
      set_cookie: '[redacted]',
      proxy_authorization: '[redacted]',
    })
  })
})
