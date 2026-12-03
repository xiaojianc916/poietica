import { describe, expect, test } from 'bun:test'
import { _internal } from '../plugin/workbuddy'

/* 与上游 0.2.47 对齐：WorkBuddy 的 msg 之外，extError 说的话与它给的 request id 不再丢。
 * 对应 plugins#1697：400 11133 到 agent 手上只剩 "Invalid request parameters"。 */

const extError = (more: Record<string, unknown> = {}) => ({
  code: '400001',
  message: 'the request parameters were rejected by the model provider',
  param: '',
  type: 'invalid_request_error',
  StatusCode: 400,
  Request: null,
  Response: null,
  ...more,
})

const REJECTED = {
  code: 11133,
  msg: 'Invalid request parameters',
  requestId: 'c80aae1d690abd7a4ea25ed6125b1aa8',
  extError: extError(),
}

describe('错误细节（0.2.47 / plugins#1697）', () => {
  test('extError 的原话、它点名的参数与错误码都进 msg', () => {
    expect(_internal.saidOf(REJECTED)).toBe(
      "Invalid request parameters: the request parameters were rejected by the model provider (model provider's code 400001)",
    )
    const named = { ...REJECTED, extError: extError({ param: 'tools[2].function.parameters' }) }
    expect(_internal.saidOf(named)).toBe(
      "Invalid request parameters: the request parameters were rejected by the model provider (param tools[2].function.parameters, model provider's code 400001)",
    )
  })

  test('extError 没多说时返回 null，错误体原样发回', () => {
    expect(_internal.saidOf({ code: 11133, msg: 'Invalid request parameters', requestId: 'r' })).toBeNull()
    expect(
      _internal.saidOf({
        code: 11153,
        msg: 'the conversation must end with a user message',
        extError: extError({ message: 'the conversation must end with a user message', param: '' }),
      }),
    ).toBeNull()
    expect(_internal.saidOf(null)).toBeNull()
    expect(_internal.saidOf({ error: { message: 'upstream timeout' } })).toBeNull()
  })

  test('长的 extError 截断，Request 与 Response 永不外发', () => {
    const long = 'x'.repeat(350)
    const said = _internal.saidOf({
      ...REJECTED,
      extError: extError({ message: long, Request: { body: 'secret prompt' }, Response: { body: 'r' } }),
    })
    expect(said).toBe(`Invalid request parameters: ${'x'.repeat(300)}… (model provider's code 400001)`)
    expect(said).not.toContain('secret')
  })

  test('request id 按它给的信封取，没有就不编', () => {
    expect(_internal.requestIdOf(REJECTED, REJECTED)).toBe('c80aae1d690abd7a4ea25ed6125b1aa8')
    expect(
      _internal.requestIdOf(
        { error: { data: { code: 14018, msg: 'Credits exhausted.', requestId: 'r2' } } },
        {
          data: { code: 14018, msg: 'Credits exhausted.', requestId: 'r2' },
        },
      ),
    ).toBe('r2')
    expect(
      _internal.requestIdOf({ error: { message: 'Illegal API invocation' } }, { message: 'Illegal API invocation' }),
    ).toBe('')
  })

  test('explained 把 11133 的信封原样留下，只补 msg', async () => {
    const res = await _internal.explained(new Response(JSON.stringify(REJECTED), { status: 400 }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.msg).toBe(
      "Invalid request parameters: the request parameters were rejected by the model provider (model provider's code 400001)",
    )
    const { msg: _said, ...rest } = body
    const { msg: _came, ...came } = REJECTED
    expect(rest).toEqual(came)
  })

  test('带提示的拒绝保留 request id；没给就不加', async () => {
    const refusal = JSON.stringify({
      code: 11128,
      msg: 'Illegal API invocation from an unapproved channel',
      requestId: '77e85b2840d5e111705b54090bc89318',
    })
    const refused = (await (await _internal.explained(new Response(refusal, { status: 400 }))).json()) as {
      error: { request_id?: string; message: string }
    }
    expect(refused.error.request_id).toBe('77e85b2840d5e111705b54090bc89318')
    expect(refused.error.message.startsWith('Illegal API invocation from an unapproved channel — ')).toBe(true)

    const none = (await (
      await _internal.explained(
        new Response(JSON.stringify({ error: { message: 'Illegal API invocation from an unapproved channel' } }), {
          status: 403,
        }),
      )
    ).json()) as { error: Record<string, unknown> }
    expect('request_id' in none.error).toBe(false)
  })
})
