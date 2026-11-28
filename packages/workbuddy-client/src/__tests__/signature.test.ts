import { beforeEach, describe, expect, test } from 'bun:test'
import type { Chat, ChatMessage } from '../plugin/types'
import { _internal } from '../plugin/workbuddy'

/* 思考签名（0.2.44）：WorkBuddy 把签名放在 delta.extra_fields，客户端不保留，反代替它存与回放。
 * 回放的名字按工具调用 id → 文本 → 思考文本；只在同一段对话、同一个账号、同一个模型里找。 */

const SITE = _internal.SITES.workbuddy!
const ACCOUNT = { type: 'oauth', access: 'a', refresh: 'r', uid: 'u1', enterpriseId: '' }
const CHAT: Chat = { messages: [{ role: 'user', content: 'hi' }] }

function scope(model = 'hy4-preview-f', session = 'sess-1'): string {
  return _internal.extraScope(SITE, ACCOUNT, model, _internal.extraConversation(CHAT, session))
}

beforeEach(() => {
  _internal.extraTurns.clear()
  _internal.extraIndex.clear()
})

describe('extra_fields 的合并与回放（0.2.44）', () => {
  test('客户端自己的合并是记录一层深合并', () => {
    const merged = _internal.mergeExtraFields(
      { reasoning_detail: { text: 'The user wants Paris.' } },
      { reasoning_detail: { content_signature: 'sig-1' }, _meta: { trace_id: 't1' } },
    )
    expect(merged).toEqual({
      reasoning_detail: { text: 'The user wants Paris.', content_signature: 'sig-1' },
      _meta: { trace_id: 't1' },
    })
    /* 新值是标量就整个替换 */
    expect(_internal.mergeExtraFields({ a: { x: 1 } }, { a: 'flat' })).toEqual({ a: 'flat' })
  })

  test('同一条消息下一轮按工具调用 id 找回签名与思考', () => {
    const s = scope()
    const tap = _internal.extraTap(s)
    expect(tap).not.toBeNull()
    tap?.chunk({
      choices: [
        {
          index: 0,
          delta: {
            reasoning_content: 'The user wants Paris.',
            extra_fields: { reasoning_detail: { text: 'The user wants Paris.' } },
          },
        },
      ],
    })
    tap?.chunk({
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'get_weather', arguments: '' } }],
            extra_fields: { reasoning_detail: { content_signature: 'sig-1' }, _meta: { trace_id: 't1' } },
          },
        },
      ],
    })
    tap?.end()

    const next: Chat = {
      messages: [
        { role: 'user', content: 'and now?' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'call-1' }] },
      ],
    }
    expect(_internal.extraFieldsOn(next, s)).toBe(1)
    const message = next.messages?.[1] as ChatMessage & { extra_fields?: unknown }
    expect(message.extra_fields).toEqual({
      reasoning_detail: { text: 'The user wants Paris.', content_signature: 'sig-1' },
      _meta: { trace_id: 't1' },
    })
    /* 客户端没带思考文本时，用它签名时的思考补上 */
    expect(next.messages?.[1]?.reasoning).toBe('The user wants Paris.')
  })

  test('自带签名的消息原样发，不覆盖', () => {
    const s = scope()
    const tap = _internal.extraTap(s)
    tap?.chunk({
      choices: [
        { index: 0, delta: { content: 'ok', extra_fields: { reasoning_detail: { content_signature: 'kept' } } } },
      ],
    })
    tap?.end()
    const next: Chat = {
      messages: [
        { role: 'assistant', content: 'ok', extra_fields: { reasoning_detail: { content_signature: 'own' } } },
      ],
    }
    expect(_internal.extraFieldsOn(next, s)).toBe(0)
    const message = next.messages?.[0] as (ChatMessage & { extra_fields?: unknown }) | undefined
    expect(message?.extra_fields).toEqual({
      reasoning_detail: { content_signature: 'own' },
    })
  })

  test('换模型或换账号就找不到了', () => {
    const tap = _internal.extraTap(scope())
    tap?.chunk({
      choices: [
        { index: 0, delta: { content: 'ok', extra_fields: { reasoning_detail: { content_signature: 'sig' } } } },
      ],
    })
    tap?.end()
    const otherModel: Chat = { messages: [{ role: 'assistant', content: 'ok' }] }
    expect(_internal.extraFieldsOn(otherModel, scope('glm-5.3'))).toBe(0)
    expect(otherModel.messages?.[0]?.extra_fields).toBeUndefined()
  })

  test('WorkBuddy 拒了签名：只摘 assistant 的 extra_fields', () => {
    const body = JSON.stringify({
      messages: [
        { role: 'user', content: 'hi', extra_fields: { keep: true } },
        { role: 'assistant', content: 'ok', extra_fields: { reasoning_detail: { content_signature: 'sig' } } },
      ],
    })
    const out = _internal.withoutExtraFields(body)
    expect(out).not.toBeNull()
    const parsed = JSON.parse(String(out)) as { messages: ChatMessage[] }
    expect(parsed.messages[1]?.extra_fields).toBeUndefined()
    expect(parsed.messages[0]?.extra_fields).toEqual({ keep: true })
    expect(_internal.withoutExtraFields(null)).toBeNull()
    expect(_internal.withoutExtraFields('not json')).toBeNull()
  })

  test('一条 JSON 答复也收，正文原样交给客户端', async () => {
    const s = scope()
    const body = JSON.stringify({
      choices: [
        {
          index: 0,
          message: {
            content: 'answer',
            reasoning_content: 'think',
            extra_fields: { reasoning_detail: { content_signature: 'sig-json' } },
          },
        },
      ],
    })
    const kept = await _internal.extraKept(new Response(body, { headers: { 'content-type': 'application/json' } }), s)
    expect(await kept.text()).toBe(body)
    /* 没有工具调用 id 就按回复文本找回 */
    const next: Chat = { messages: [{ role: 'assistant', content: 'answer' }] }
    expect(_internal.extraFieldsOn(next, s)).toBe(1)
    const message = next.messages?.[0] as (ChatMessage & { extra_fields?: unknown }) | undefined
    expect(message?.extra_fields).toEqual({
      reasoning_detail: { content_signature: 'sig-json' },
    })
    expect(next.messages?.[0]?.reasoning).toBe('think')
  })
})
