import { hairline, Icon, TextField } from '@poietica/design-system'
import { pickerRuntime } from '@poietica/feature-browser/picker-runtime'
import {
  colorScheme,
  computed,
  effect,
  reduceMotion,
  type Signal,
  signal,
  Text,
  token,
  View,
  type ViewRef,
  type ViewStyle,
  WebView,
  type WebViewRef,
} from 'nsh'
import { Button } from 'nsh-ui'
import { AgentGlow, type AgentGlowPoint, type AgentGlowRect } from './agent-glow'
import type { BrowserRuntime, BrowserTab } from './browser-runtime'
import { BrowserOverflowMenu } from './overflow-menu'
import type { PickedElementView } from './picker-message'
import { zoomScript } from './zoom'

export interface BrowserPageProps {
  readonly runtime: BrowserRuntime
  readonly pointer?: () => AgentGlowPoint | null
  readonly onPickElement?: (picked: PickedElementView) => void
  readonly onReport?: (message: string, cause?: unknown) => void
}

function tint(css: string, percent: number): string {
  return `color-mix(in srgb, ${css} ${percent}%, transparent)`
}

function dockRule(): string {
  return token('dock-rule')
}

function viewportStyle(): ViewStyle {
  return {
    flex: 1,
    minHeight: 0,
    position: 'relative',
  }
}

interface BrowserGlowState {
  readonly visible: Signal<boolean>
  readonly lit: () => boolean
  readonly card: () => AgentGlowRect | null
  readonly pointer: () => AgentGlowPoint | null
  readonly measure: () => void
  readonly setCardRef: (node: ViewRef | undefined) => void
}

function createBrowserGlow(
  runtime: BrowserRuntime,
  pointer: (() => AgentGlowPoint | null) | undefined,
): BrowserGlowState {
  const visible = signal(false)
  const cardRect = signal<AgentGlowRect | null>(null)
  let cardRef: ViewRef | undefined
  const measure = (): void => {
    const node = cardRef
    if (node === undefined) return
    void node
      .measure()
      .then((measured) => {
        if (measured === null) return
        cardRect.set({
          x: measured.pagePosition.x,
          y: measured.pagePosition.y,
          width: measured.bounds.size.width,
          height: measured.bounds.size.height,
        })
      })
      .catch(() => undefined)
  }
  return {
    visible,
    lit: () => runtime.driven(),
    card: () => cardRect(),
    pointer: () => pointer?.() ?? null,
    measure,
    setCardRef: (node) => {
      cardRef = node
    },
  }
}

export function BrowserPage(props: BrowserPageProps) {
  const runtime = props.runtime
  const views = signal<ReadonlyMap<string, WebViewRef>>(new Map())
  const glow = createBrowserGlow(runtime, props.pointer)
  let addressRef: { focus(): void; blur(): void } | null = null
  let blurTimer: ReturnType<typeof setTimeout> | undefined
  const active = (): BrowserTab | null => runtime.active()
  effect(() => {
    glow.visible()
    queueMicrotask(glow.measure)
  })
  const canDrive = (): boolean => {
    const tab = active()
    return tab !== null && tab.url !== ''
  }
  const picking = (): boolean => {
    const tab = active()
    return tab !== null && runtime.isPicking(tab.id)
  }
  const activeError = (): string | null => active()?.error ?? null
  const emptyActive = (): boolean => {
    const tab = active()
    return tab === null || tab.url === ''
  }
  const bindView = (id: string, view: WebViewRef | null): void => {
    views.update((held) => {
      if (view === null ? !held.has(id) : held.get(id) === view) return held
      const next = new Map(held)
      if (view === null) next.delete(id)
      else next.set(id, view)
      return next
    })
  }
  const viewOf = (id: string | null): WebViewRef | null => (id === null ? null : (views().get(id) ?? null))

  let initialized = false
  effect(() => {
    if (!initialized && runtime.tabs().length === 0) {
      initialized = true
      void Promise.resolve().then(() => runtime.newTab())
    }
  })

  const clearBlurTimer = (): void => {
    if (blurTimer !== undefined) {
      clearTimeout(blurTimer)
      blurTimer = undefined
    }
  }

  let handledFocus = 0
  effect(() => {
    const request = runtime.focusRequest()
    if (request === handledFocus) return
    handledFocus = request
    clearBlurTimer()
    addressRef?.focus()
  })

  const commitAddress = (): void => {
    const raw = (active()?.address ?? '').trim()
    if (raw === '') return
    const tab = active()
    if (tab === null) {
      const id = runtime.newTab()
      runtime.go(id, raw)
      return
    }
    runtime.go(tab.id, raw)
    addressRef?.blur()
  }

  const editAddress = (event: { value: string }): void => {
    const tab = active()
    if (tab !== null) {
      runtime.setEditing(tab.id, true)
      runtime.setAddress(tab.id, event.value)
      return
    }
    const id = runtime.newTab()
    runtime.setEditing(id, true)
    runtime.setAddress(id, event.value)
  }

  const focusAddress = (): void => {
    clearBlurTimer()
    const tab = active()
    if (tab !== null) runtime.setEditing(tab.id, true)
  }

  const blurAddress = (): void => {
    const tab = active()
    if (tab === null) return
    const id = tab.id
    clearBlurTimer()
    blurTimer = setTimeout(() => {
      blurTimer = undefined
      if (runtime.activeId() !== id) return
      const current = runtime.tabs().find((row) => row.id === id)
      if (current === undefined) return
      runtime.setEditing(id, false)
      runtime.setAddress(id, current.url)
    }, 180)
  }

  const reloadActive = (): void => {
    const tab = active()
    if (tab === null) return
    const view = viewOf(tab.id)
    if (tab.loading) {
      runtime.stop(tab.id)
      view?.stopLoading()
      return
    }
    runtime.reload(tab.id)
    if (view === null) return
    if (tab.error === null) view.reload()
    else if (tab.url !== '') view.load({ src: tab.url })
  }

  effect(() => () => {
    runtime.cancelPick()
    clearBlurTimer()
  })

  const loading = (): boolean => active()?.loading === true

  return (
    <View testID="browser-page" style={{ flex: 1, minHeight: 0, backgroundColor: token('background') }}>
      <View
        style={{
          height: 40,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 8,
          borderBottomWidth: hairline(),
          borderBottomColor: dockRule(),
          position: 'relative',
        }}
      >
        {!loading() ? null : (
          <View
            testID="browser-loading-bar"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: -hairline(),
              height: 2,
              pointerEvents: 'none',
              backgroundColor: tint(token('foreground'), 40),
              animationName: reduceMotion() ? 'none' : 'pulse',
              animationDuration: '2s',
              animationIterationCount: 'infinite',
            }}
          />
        )}
        <ToolbarButton
          testID="browser-back"
          icon="ArrowLeft"
          label="后退"
          disabled={!canDrive() || active()?.canGoBack !== true}
          onPress={() => {
            const tab = active()
            if (tab !== null) viewOf(tab.id)?.goBack()
          }}
        />
        <ToolbarButton
          testID="browser-forward"
          icon="ArrowRight"
          label="前进"
          disabled={!canDrive() || active()?.canGoForward !== true}
          onPress={() => {
            const tab = active()
            if (tab !== null) viewOf(tab.id)?.goForward()
          }}
        />
        <ToolbarButton
          testID="browser-reload"
          icon={loading() ? 'Square' : 'RotateCw'}
          label={loading() ? '停止' : '刷新'}
          disabled={!canDrive()}
          onPress={reloadActive}
        />
        <TextField
          variant="bare"
          testID="browser-address"
          inputRef={(ref) => {
            addressRef = ref
          }}
          accessibilityLabel="地址栏"
          value={active()?.address ?? ''}
          placeholder="输入网址后回车"
          selectTextOnFocus
          onChange={editAddress}
          onSubmit={commitAddress}
          onFocus={focusAddress}
          onBlur={blurAddress}
          style={{
            flex: 1,
            minWidth: 0,
            height: 28,
            minHeight: 28,
            paddingHorizontal: 10,
            paddingVertical: 0,
            borderWidth: 1,
            borderColor: token('divider'),
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            backgroundColor: 'transparent',
            color: token('foreground'),
            fontSize: 12,
            lineHeight: 16,
            placeholderColor: tint(token('foreground'), 50),
            caretColor: token('foreground'),
            selectionColor: token('selection-background'),
          }}
        />
        <ToolbarButton
          testID="browser-pick"
          icon="MousePointerClick"
          label={picking() ? '关闭元素选择' : '选择网页元素'}
          disabled={!canDrive()}
          pressed={picking()}
          accent
          onPress={() => {
            if (!canDrive()) return
            runtime.togglePick()
          }}
        />
        <BrowserOverflowMenu runtime={runtime} />
      </View>

      <View testID="browser-viewport" ref={glow.setCardRef} onLayout={glow.measure} style={viewportStyle()}>
        <If when={activeError() !== null}>
          <View style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('destructive') }}>{activeError() ?? ''}</Text>
          </View>
        </If>

        <View style={{ flex: 1, minHeight: 0 }}>
          <Each of={runtime.tabs()} key={(tab) => tab.id}>
            {(tab) => (
              <BrowserTabPane
                runtime={runtime}
                tab={tab}
                active={runtime.activeId() === tab().id}
                onView={bindView}
                onPickElement={props.onPickElement}
                onReport={props.onReport}
              />
            )}
          </Each>

          <If when={emptyActive()}>
            <View
              testID="browser-empty"
              style={{
                flex: 1,
                minHeight: 0,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                paddingHorizontal: 24,
              }}
            >
              <View style={{ opacity: 0.3 }}>
                <Icon name="Globe" color={token('foreground')} size={24} />
              </View>
              <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>
                浏览器
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground'), opacity: 0.5 }}>
                粘贴或输入 URL 以打开网页。
              </Text>
            </View>
          </If>

          <AgentGlow lit={glow.lit} visible={glow.visible} card={glow.card} pointer={glow.pointer} />
        </View>
      </View>
    </View>
  )
}

interface BrowserTabPaneProps {
  readonly runtime: BrowserRuntime
  readonly tab: () => BrowserTab
  readonly active: boolean
  readonly onView: (id: string, view: WebViewRef | null) => void
  readonly onPickElement?: (picked: PickedElementView) => void
  readonly onReport?: (message: string, cause?: unknown) => void
}

function BrowserTabPane(props: BrowserTabPaneProps) {
  const runtime = props.runtime
  const tabId = props.tab().id
  const navigation = computed<{ readonly navSeq: number; readonly url: string }>((previous) => {
    const tab = props.tab()
    if (previous !== undefined && previous.navSeq === tab.navSeq) return previous
    return { navSeq: tab.navSeq, url: tab.url }
  })
  const source = computed(() => navigation().url)
  const view = signal<WebViewRef | null>(null)
  let seenNavSeq = navigation().navSeq
  let requestedUrl = navigation().url
  let appliedZoom = ''

  effect(() => {
    const nav = navigation()
    if (nav.navSeq === seenNavSeq) return
    seenNavSeq = nav.navSeq
    if (nav.url === '') return
    if (nav.url !== requestedUrl) {
      requestedUrl = nav.url
      return
    }
    view()?.load({ src: nav.url })
  })

  effect(() => {
    const tab = props.tab()
    if (tab.loading) {
      appliedZoom = ''
      return
    }
    if (tab.url === '' || tab.error !== null) return
    const ref = view()
    if (ref === null) return
    const key = `${tab.url}#${String(tab.zoom)}`
    if (key === appliedZoom) return
    appliedZoom = key
    void ref.evaluate(zoomScript(tab.zoom)).catch(() => undefined)
  })

  effect(() => {
    const command = runtime.pickCommand()
    if (command === null || command.tabId !== tabId) return
    const ref = view()
    if (command.mode === 'cancel') {
      if (ref !== null) void ref.evaluate('window.__poieticaElementPicker?.cancel()').catch(() => undefined)
      return
    }
    if (ref === null) {
      void Promise.resolve().then(() => {
        runtime.cancelPick()
        props.onReport?.('拾取没能开始', '浏览器页面还没准备好')
      })
      return
    }
    const args = {
      token: command.token,
      theme: colorScheme() === 'dark' ? 'dark' : 'light',
      postMessage: true,
    }
    ref.injectJavaScript(`(${pickerRuntime.toString()})(${JSON.stringify(args)});`)
  })

  effect(() => () => {
    props.onView(tabId, null)
  })

  return (
    <View
      testID={`browser-pane-${tabId}`}
      style={{
        flex: 1,
        minHeight: 0,
        display: props.active && props.tab().url !== '' ? 'flex' : 'none',
      }}
    >
      <If when={props.tab().url !== ''}>
        <WebView
          testID="browser-webview"
          ref={(ref) => {
            view.set(ref)
            props.onView(tabId, ref)
          }}
          src={source()}
          style={{ flex: 1, minHeight: 0 }}
          onLoadStart={(event) => runtime.onLoadStart(tabId, event)}
          onLoad={(event) => runtime.onNavigation(tabId, event)}
          onNavigationStateChange={(event) => runtime.onNavigation(tabId, event)}
          onMessage={(event) => {
            const picked = runtime.receivePickMessage(tabId, event.data)
            if (picked !== null) props.onPickElement?.(picked)
          }}
          onError={(event) => {
            runtime.onError(tabId, event.message)
            if (runtime.isPicking(tabId)) runtime.cancelPick()
          }}
        />
      </If>
    </View>
  )
}

function ToolbarButton(props: {
  readonly testID: string
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly label: string
  readonly disabled?: boolean
  readonly pressed?: boolean
  readonly accent?: boolean
  readonly onPress: () => void
}) {
  const hovered = signal(false)
  const disabled = () => props.disabled === true
  const pressed = () => props.pressed === true
  const opacity = () => (disabled() ? 0.3 : pressed() ? 1 : 0.6)
  const background = () => (pressed() ? tint(token('foreground'), 10) : 'transparent')
  const iconColor = () =>
    props.accent === true && !disabled() && (pressed() || hovered()) ? token('primary') : token('foreground')
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={props.testID}
      focusable={!disabled()}
      accessibilityLabel={props.label}
      accessibilityState={{
        disabled: disabled(),
        ...(props.pressed === undefined ? {} : { pressed: pressed() }),
      }}
      onPress={() => {
        if (!disabled()) props.onPress()
      }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={
        disabled()
          ? undefined
          : { backgroundColor: pressed() ? tint(token('foreground'), 10) : token('launcher'), opacity: 1 }
      }
      style={{
        width: 24,
        height: 24,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: background(),
        opacity: opacity(),
      }}
    >
      <Icon name={props.icon} color={iconColor()} size={16} />
    </Button>
  )
}
