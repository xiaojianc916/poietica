import { describe, expect, test } from 'bun:test'
import type { IntelligentUiState } from '../../contract'
import type { FrameMessage, TweakGroup } from '../bridge'
import {
  type FrameAsk,
  type HostMessage,
  openFrameSession,
  PREVIEW_INTERVAL_MS,
  SEND_INTERVAL_MS,
  STATE_SAVE_DELAY_MS,
} from '../session'

const tick = () => Bun.sleep(5)

function rig(live = false, state: IntelligentUiState | null = null) {
  const posted: HostMessage[] = []
  const saved: IntelligentUiState[] = []
  const sent: string[] = []
  const drafted: string[] = []
  const opened: string[] = []
  const heights: number[] = []
  const asks: FrameAsk[] = []
  const fails: string[] = []
  const tweaks: (readonly TweakGroup[])[] = []
  let now = 1000
  let rendered = 0
  let escaped = 0
  const session = openFrameSession({
    content: { html: '<p>v1</p>', bare: false, wide: false },
    live,
    actions: {
      send: (text) => sent.push(text),
      draft: (text) => drafted.push(text),
      open: (url) => opened.push(url),
      loadState: async () => state,
      saveState: async (next) => {
        saved.push(next)
      },
    },
    view: {
      post: (message) => posted.push(message),
      look: () => ({ css: ':root{--color-text:#111}', theme: 'dark' }),
      vendorsFor: () => ({ 'd3-7.9.2.min.js': 'd3()' }),
      resize: (height) => heights.push(height),
      fail: (message) => fails.push(message),
      ask: (ask) => asks.push(ask),
      tweaks: (groups) => tweaks.push(groups),
      rendered: () => {
        rendered += 1
      },
      escape: () => {
        escaped += 1
      },
    },
    now: () => now,
  })
  return {
    session,
    posted,
    saved,
    sent,
    drafted,
    opened,
    heights,
    asks,
    fails,
    tweaks,
    rendered: () => rendered,
    escaped: () => escaped,
    advance: (ms: number) => {
      now += ms
    },
  }
}

const frame = (message: FrameMessage): FrameMessage => message

describe('智能界面会话（nsh WebView 通道）', () => {
  test('预览 → 定稿：先发预览，定稿后发 render 带状态与随包库', async () => {
    const r = rig(false, { model: '{"a":1}', view: null, tweaks: null })
    r.session.start()
    expect(r.posted[0]).toMatchObject({ type: 'poietica:render', preview: true, html: '<p>v1</p>', theme: 'dark' })
    r.session.preview('<p>v2</p>')
    expect(r.posted[1]).toEqual({ type: 'preview', html: '<p>v2</p>' })
    r.session.finish({ html: '<p>done</p>', bare: false, wide: true })
    await tick()
    const live = r.posted.at(-1)
    expect(live).toMatchObject({
      type: 'poietica:render',
      html: '<p>done</p>',
      wide: true,
      state: { model: '{"a":1}', view: null, tweaks: null },
      vendors: { 'd3-7.9.2.min.js': 'd3()' },
    })
    expect(live).not.toHaveProperty('preview')
    expect(r.rendered()).toBe(1)
  })

  test('预览更新合并：首帧立即发，密集增量按间隔补发最新，定稿取消待发预览', async () => {
    const r = rig(false)
    r.session.start()
    r.session.preview('<p>a</p>')
    r.session.preview('<p>b</p>')
    expect(r.posted.filter((message) => message.type === 'preview')).toEqual([{ type: 'preview', html: '<p>a</p>' }])
    await Bun.sleep(PREVIEW_INTERVAL_MS + 40)
    expect(r.posted.filter((message) => message.type === 'preview').at(-1)).toEqual({
      type: 'preview',
      html: '<p>b</p>',
    })
    r.session.preview('<p>c</p>')
    r.session.finish({ html: '<p>final</p>', bare: false, wide: false })
    await Bun.sleep(PREVIEW_INTERVAL_MS + 40)
    expect(r.posted.some((message) => message.type === 'preview' && message.html === '<p>c</p>')).toBe(false)
    expect(r.posted.at(-1)).toMatchObject({ type: 'poietica:render', html: '<p>final</p>' })
  })

  test('高度任何阶段都上报；定稿前只认高度、其余消息忽略', async () => {
    const r = rig(false)
    r.session.start()
    r.session.onFrame(frame({ type: 'state', model: '{"a":2}', view: null, tweaks: null }))
    r.session.onFrame(frame({ type: 'height', height: 120 }))
    expect(r.heights).toEqual([120])
    expect(r.saved).toEqual([])
  })

  test('无手势的 send 改成确认条；有手势直接发，1 秒内太密也改成确认条', async () => {
    const r = rig(true)
    r.session.start()
    await tick()
    r.session.onFrame(frame({ type: 'height', height: 80 }))
    r.session.onFrame(frame({ type: 'send', text: '选 B', gesture: false }))
    expect(r.asks).toEqual([{ kind: 'send', text: '选 B' }])
    expect(r.sent).toEqual([])
    r.session.onFrame(frame({ type: 'send', text: '选 B', gesture: true }))
    expect(r.sent).toEqual(['选 B'])
    r.advance(SEND_INTERVAL_MS / 2)
    r.session.onFrame(frame({ type: 'send', text: '再来', gesture: true }))
    expect(r.sent).toEqual(['选 B'])
    expect(r.asks).toHaveLength(2)
    r.advance(SEND_INTERVAL_MS)
    r.session.onFrame(frame({ type: 'send', text: '再来', gesture: true }))
    expect(r.sent).toEqual(['选 B', '再来'])
  })

  test('状态去抖写回；调整组登记、改值回送、撤组收起；卸载立即写回', async () => {
    const r = rig(true)
    r.session.start()
    await tick()
    r.session.onFrame(frame({ type: 'height', height: 80 }))
    r.session.onFrame(frame({ type: 'state', model: '{"a":3}', view: null, tweaks: null }))
    expect(r.saved).toEqual([])
    await Bun.sleep(STATE_SAVE_DELAY_MS + 80)
    expect(r.saved).toEqual([{ model: '{"a":3}', view: null, tweaks: null }])

    const group: TweakGroup = {
      id: 1,
      label: '密度',
      controls: [{ type: 'range', key: 'gap', label: '间距', min: 0, max: 20, step: 1, unit: 'px', value: 4 }],
      values: { gap: 4 },
    }
    r.session.onFrame(frame({ type: 'tweak', op: 'register', group }))
    expect(r.tweaks.at(-1)).toEqual([group])
    r.session.setTweak(1, { gap: 12 })
    expect(r.posted.at(-1)).toEqual({ type: 'tweak.values', id: 1, values: { gap: 12 } })
    expect(r.tweaks.at(-1)?.[0]?.values).toEqual({ gap: 12 })
    r.session.onFrame(frame({ type: 'tweak', op: 'dispose', id: 1 }))
    expect(r.tweaks.at(-1)).toEqual([])
    r.session.onFrame(frame({ type: 'state', model: '{"a":4}', view: null, tweaks: null }))
    r.session.dispose()
    expect(r.saved.at(-1)).toEqual({ model: '{"a":4}', view: null, tweaks: null })
  })

  test('错误、Esc 转告与非法链接', async () => {
    const r = rig(true)
    r.session.start()
    await tick()
    r.session.onFrame(frame({ type: 'height', height: 80 }))
    r.session.onFrame(frame({ type: 'error', message: '炸了' }))
    expect(r.fails).toEqual(['炸了'])
    r.session.onFrame(frame({ type: 'escape' }))
    expect(r.escaped()).toBe(1)
    r.session.onFrame(frame({ type: 'open', url: 'javascript:alert(1)', gesture: true }))
    expect(r.opened).toEqual([])
    r.session.onFrame(frame({ type: 'open', url: 'https://example.com', gesture: true }))
    expect(r.opened).toEqual(['https://example.com/'])
  })
})
