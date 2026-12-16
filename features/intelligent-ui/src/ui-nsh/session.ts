import { INTELLIGENT_UI_TWEAK_GROUPS_MAX, type IntelligentUiState } from '../contract'
import { coerceTweak, externalUrlOf, type FrameMessage, parseFrameMessage, type TweakGroup } from './bridge'

/*
 * 一个界面实例与外壳之间的会话：宿主收 FrameMessage、发宿主消息。
 * 与 Electron 版同一条状态机（预览 → 定稿、状态回写去抖、调整组登记、send/draft/open 手势门槛），
 * 只是通道从 MessageChannel 换成 nsh WebView 的字符串消息（外壳经 token 封套只转交小桥的话）。
 */

export type FrameAsk =
  { readonly kind: 'send' | 'draft'; readonly text: string } | { readonly kind: 'open'; readonly url: string }

export interface FrameActions {
  readonly send: (text: string) => void
  readonly draft: (text: string) => void
  readonly open: (url: string) => void
  readonly loadState: () => Promise<IntelligentUiState | null>
  readonly saveState: (state: IntelligentUiState) => Promise<void>
}

export interface FrameContent {
  readonly html: string
  readonly bare: boolean
  readonly wide: boolean
}

export interface FrameLook {
  readonly css: string
  readonly theme: 'dark' | 'light'
}

export type HostMessage =
  | {
      readonly type: 'poietica:render'
      readonly preview?: true
      readonly html: string
      readonly css: string
      readonly theme: 'dark' | 'light'
      readonly bare: boolean
      readonly wide: boolean
      readonly state?: IntelligentUiState
      readonly vendors?: Readonly<Record<string, string>>
    }
  | { readonly type: 'preview'; readonly html: string }
  | ({ readonly type: 'theme' } & FrameLook)
  | { readonly type: 'tweak.values'; readonly id: number; readonly values: Readonly<Record<string, unknown>> }

export interface FrameView {
  readonly post: (message: HostMessage) => void
  readonly look: () => FrameLook
  /** 要随 state 下发的随包库正文（界面的 html 里精确引用了哪些） */
  readonly vendorsFor: (html: string) => Readonly<Record<string, string>>
  readonly resize: (height: number) => void
  readonly fail: (message: string) => void
  readonly ask: (ask: FrameAsk) => void
  readonly tweaks: (groups: readonly TweakGroup[]) => void
  readonly rendered: () => void
  readonly escape?: () => void
}

export interface FrameSession {
  start(): void
  preview(html: string): void
  finish(content: FrameContent): void
  retheme(): void
  onFrame(message: FrameMessage): void
  setTweak(id: number, values: unknown): void
  state(): IntelligentUiState
  dispose(): void
}

export const SEND_INTERVAL_MS = 1000
export const STATE_SAVE_DELAY_MS = 300

const EMPTY_STATE: IntelligentUiState = { model: null, view: null, tweaks: null }

/** 卡片工具条 / 导出 / 展开的共同前提：真界面已经投递，并且高度已经量到。 */
export function canUseTools(live: boolean, ready: boolean, rendered: boolean): boolean {
  return live && ready && rendered
}

export function tweakingAfterGroups(tweaking: boolean, groupCount: number): boolean {
  return groupCount === 0 ? false : tweaking
}

export function performAsk(actions: FrameActions, ask: FrameAsk): void {
  if (ask.kind === 'open') actions.open(ask.url)
  else if (ask.kind === 'draft') actions.draft(ask.text)
  else actions.send(ask.text)
}

function askOf(message: Extract<FrameMessage, { type: 'send' | 'draft' | 'open' }>): FrameAsk | null {
  if (message.type !== 'open') return { kind: message.type, text: message.text }
  const url = externalUrlOf(message.url)
  return url === null ? null : { kind: 'open', url }
}

export function openFrameSession(o: {
  readonly content: FrameContent
  readonly live: boolean
  readonly actions: FrameActions
  readonly view: FrameView
  readonly now?: () => number
}): FrameSession {
  const now = o.now ?? Date.now
  let content = o.content
  let live = o.live
  let initial: Promise<IntelligentUiState | null> | null = null
  let started = false
  let rendered = false
  let renderPosted = false
  let rendering = false
  let disposed = false
  let lastSend = Number.NEGATIVE_INFINITY
  let current: IntelligentUiState = EMPTY_STATE
  let unsaved: IntelligentUiState | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const groups = new Map<number, TweakGroup>()

  const loadOnce = (): Promise<IntelligentUiState | null> => {
    initial ??= o.actions.loadState().catch(() => null)
    return initial
  }
  if (live) void loadOnce()

  const save = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (unsaved === null) return
    const state = unsaved
    unsaved = null
    void o.actions.saveState(state).catch(() => undefined)
  }

  const showTweaks = (): void => o.view.tweaks([...groups.values()])

  /*
   * 外壳自己已经验证过 isTrusted 与 userActivation（它在同一页闭包里，widget 拿不到它的
   * 捕获监听器与 token），这里只认 gesture 位；没有手势的那条改成确认条，不替用户做。
   */
  const act = (message: Extract<FrameMessage, { type: 'send' | 'draft' | 'open' }>): void => {
    const ask = askOf(message)
    if (ask === null) return
    if (!message.gesture) {
      o.view.ask(ask)
      return
    }
    if (ask.kind === 'send') {
      const at = now()
      if (at - lastSend < SEND_INTERVAL_MS) {
        o.view.ask(ask)
        return
      }
      lastSend = at
    }
    performAsk(o.actions, ask)
  }

  const applyTweak = (message: Extract<FrameMessage, { type: 'tweak' }>): void => {
    if (message.op === 'dispose') {
      groups.delete(message.id)
      showTweaks()
      return
    }
    if (groups.size >= INTELLIGENT_UI_TWEAK_GROUPS_MAX && !groups.has(message.group.id)) {
      showTweaks()
      return
    }
    const labelTaken = [...groups.values()].some(
      (group) => group.id !== message.group.id && group.label === message.group.label,
    )
    if (!labelTaken) groups.set(message.group.id, message.group)
    showTweaks()
  }

  const route = (message: FrameMessage): void => {
    switch (message.type) {
      case 'height':
        o.view.resize(message.height)
        return
      case 'state':
        current = { model: message.model, view: message.view, tweaks: message.tweaks }
        unsaved = current
        if (timer === null) timer = setTimeout(save, STATE_SAVE_DELAY_MS)
        return
      case 'tweak':
        applyTweak(message)
        return
      case 'error':
        o.view.fail(message.message)
        return
      case 'escape':
        o.view.escape?.()
        return
      default:
        act(message)
    }
  }

  const onFrame = (message: FrameMessage): void => {
    if (disposed) return
    if (!renderPosted && message.type !== 'height') return
    route(message)
  }

  const renderMessage = (state: IntelligentUiState | null): HostMessage => {
    const { css, theme } = o.view.look()
    return {
      type: 'poietica:render',
      html: content.html,
      css,
      theme,
      bare: content.bare,
      wide: content.wide,
      state: state ?? EMPTY_STATE,
      vendors: o.view.vendorsFor(content.html),
    }
  }

  const failDelivery = (cause: unknown): void => {
    renderPosted = false
    rendered = false
    rendering = false
    if (!disposed) o.view.fail(cause instanceof Error && cause.message !== '' ? cause.message : '界面没能显示')
  }

  const deliverRender = async (): Promise<void> => {
    let state: IntelligentUiState | null
    try {
      state = await loadOnce()
    } catch (cause) {
      failDelivery(cause)
      return
    }
    if (disposed || rendered) {
      rendering = false
      return
    }
    current = state ?? EMPTY_STATE
    renderPosted = true
    o.view.post(renderMessage(state))
    rendered = true
    rendering = false
    if (!disposed) o.view.rendered()
  }

  const goLive = (): void => {
    if (disposed || rendered || rendering) return
    rendering = true
    void deliverRender()
  }

  return {
    start() {
      if (disposed) return
      if (started) {
        if (live && !rendered && !rendering) goLive()
        return
      }
      started = true
      if (live) {
        goLive()
        return
      }
      const { css, theme } = o.view.look()
      o.view.post({
        type: 'poietica:render',
        preview: true,
        html: content.html,
        css,
        theme,
        bare: content.bare,
        wide: content.wide,
      })
    },
    preview(html) {
      if (live || disposed || html === content.html) return
      content = { ...content, html }
      if (started) o.view.post({ type: 'preview', html })
    },
    finish(next) {
      if (disposed || rendered) return
      if (live) {
        if (started && !rendering) goLive()
        return
      }
      live = true
      content = next
      void loadOnce()
      if (started) goLive()
    },
    retheme() {
      if (!started || disposed) return
      const { css, theme } = o.view.look()
      o.view.post({ type: 'theme', css, theme })
    },
    onFrame(message) {
      onFrame(message)
    },
    setTweak(id, values) {
      const group = groups.get(id)
      if (group === undefined || disposed) return
      if (typeof values !== 'object' || values === null || Array.isArray(values)) return
      const given = values as Readonly<Record<string, unknown>>
      const next = { ...group.values }
      for (const control of group.controls) {
        if (Object.hasOwn(given, control.key))
          next[control.key] = coerceTweak(control, given[control.key]) ?? control.value
      }
      groups.set(id, { ...group, values: next })
      o.view.post({ type: 'tweak.values', id, values: next })
      showTweaks()
    },
    state: () => current,
    dispose() {
      if (disposed) return
      disposed = true
      save()
      unsaved = null
      const hadGroups = groups.size > 0
      groups.clear()
      if (hadGroups) o.view.tweaks([])
    },
  }
}

export { parseFrameMessage }
