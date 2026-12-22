import { hairline, Icon, Pressable, TextField } from '@poietica/design-system'
import { pickerRuntime } from '@poietica/feature-browser/picker-runtime'
import {
  colorScheme,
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
  const webview = signal<WebViewRef | null>(null)
  const glow = createBrowserGlow(runtime, props.pointer)
  let addressRef: { focus(): void } | null = null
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

  let initialized = false
  effect(() => {
    if (!initialized && runtime.tabs().length === 0) {
      initialized = true
      void Promise.resolve().then(() => runtime.newTab())
    }
  })

  let handledFocus = 0
  effect(() => {
    const request = runtime.focusRequest()
    if (request === handledFocus) return
    handledFocus = request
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
  }

  const editAddress = (value: string): void => {
    const tab = active()
    if (tab !== null) {
      runtime.setEditing(tab.id, true)
      runtime.setAddress(tab.id, value)
      return
    }
    const id = runtime.newTab()
    runtime.setEditing(id, true)
    runtime.setAddress(id, value)
  }

  const blurAddress = (): void => {
    const tab = active()
    if (tab === null) return
    const id = tab.id
    if (blurTimer !== undefined) clearTimeout(blurTimer)
    blurTimer = setTimeout(() => {
      blurTimer = undefined
      if (runtime.activeId() !== id) return
      const current = runtime.tabs().find((row) => row.id === id)
      if (current === undefined) return
      runtime.setEditing(id, false)
      runtime.setAddress(id, current.url)
    }, 180)
  }

  const navigate = (event: Parameters<BrowserRuntime['onNavigation']>[1]): void => {
    const id = runtime.activeId()
    if (id !== null) runtime.onNavigation(id, event)
  }

  const fail = (message: string): void => {
    const id = runtime.activeId()
    if (id === null) return
    runtime.onError(id, message)
    if (runtime.isPicking(id)) runtime.cancelPick()
  }

  let appliedZoom = ''
  const applyZoom = (view: WebViewRef, level: number): void => {
    void view.evaluate(zoomScript(level)).catch((error: unknown) => {
      props.onReport?.('缩放没能应用', error)
    })
  }
  effect(() => {
    const id = runtime.activeId()
    const level = runtime.zoomOfActive()
    const key = `${id ?? ''}:${String(level)}`
    if (key === appliedZoom) return
    appliedZoom = key
    const view = webview()
    if (view !== null) applyZoom(view, level)
  })

  let handledPick = runtime.pickCommand()?.seq ?? 0
  effect(() => {
    const command = runtime.pickCommand()
    if (command === null || command.seq === handledPick) return
    handledPick = command.seq
    const view = webview()
    if (view === null) {
      if (command.mode === 'start') {
        void Promise.resolve().then(() => {
          runtime.cancelPick()
          props.onReport?.('拾取没能开始', '浏览器页面还没准备好')
        })
      }
      return
    }
    if (command.mode === 'cancel') {
      void view.evaluate('window.__poieticaElementPicker?.cancel()').catch(() => undefined)
      return
    }
    const args = {
      token: command.token,
      theme: colorScheme() === 'dark' ? 'dark' : 'light',
      postMessage: true,
    }
    const script = `(${pickerRuntime.toString()})(${JSON.stringify(args)});`
    view.injectJavaScript(script)
  })

  effect(() => () => {
    runtime.cancelPick()
    if (blurTimer !== undefined) {
      clearTimeout(blurTimer)
      blurTimer = undefined
    }
  })

  const loading = (): boolean => active()?.loading === true

  return (
    <View testID="browser-page" style={{ flex: 1, minHeight: 0, backgroundColor: token('cp-ground') }}>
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
            webview()?.goBack()
          }}
        />
        <ToolbarButton
          testID="browser-forward"
          icon="ArrowRight"
          label="前进"
          disabled={!canDrive() || active()?.canGoForward !== true}
          onPress={() => {
            webview()?.goForward()
          }}
        />
        <ToolbarButton
          testID="browser-reload"
          icon={loading() ? 'Square' : 'RotateCw'}
          label={loading() ? '停止' : '刷新'}
          disabled={!canDrive()}
          onPress={() => {
            const tab = active()
            if (tab === null) return
            if (loading()) {
              webview()?.stopLoading()
              runtime.stop(tab.id)
            } else {
              runtime.reload(tab.id)
              webview()?.reload()
            }
          }}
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
          onFocus={() => {
            const tab = active()
            if (tab !== null) runtime.setEditing(tab.id, true)
          }}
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
          focusStyle={{ borderColor: token('divider') }}
        />
        <ToolbarButton
          testID="browser-pick"
          icon="SquareDashedMousePointer"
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
        {active()?.error == null ? null : (
          <View style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('destructive') }}>{active()?.error ?? ''}</Text>
          </View>
        )}

        {active() === null || active()?.url === '' ? (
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
            <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>浏览器</Text>
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground'), opacity: 0.5 }}>
              粘贴或输入 URL 以打开网页。
            </Text>
          </View>
        ) : (
          <WebView
            testID="browser-webview"
            ref={(ref) => {
              webview.set(ref)
            }}
            src={active()?.url ?? ''}
            style={{ flex: 1, minHeight: 0 }}
            onLoadStart={(event) => {
              const id = runtime.activeId()
              if (id !== null) runtime.onLoadStart(id, event)
            }}
            onLoad={(event) => {
              navigate(event)
              const view = webview()
              if (view !== null) applyZoom(view, runtime.zoomOfActive())
            }}
            onNavigationStateChange={navigate}
            onMessage={(event) => {
              const id = runtime.activeId()
              if (id === null) return
              const picked = runtime.receivePickMessage(id, event.data)
              if (picked !== null) props.onPickElement?.(picked)
            }}
            onError={(event) => fail(event.message)}
          />
        )}

        <AgentGlow lit={glow.lit} visible={glow.visible} card={glow.card} pointer={glow.pointer} />
      </View>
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
    <Pressable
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
    </Pressable>
  )
}
