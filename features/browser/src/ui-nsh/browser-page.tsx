import { color, hairline, Icon, points } from '@poietica/design-system/nsh'
import { pickerRuntime } from '@poietica/feature-browser/picker-runtime'
import { colorScheme, effect, reduceMotion, signal, Text, View, WebView, type WebViewRef } from 'nsh'
import { Input } from 'nsh/base'
import type { BrowserRuntime, BrowserTab } from './browser-runtime'
import { BrowserOverflowMenu } from './overflow-menu'
import type { PickedElementView } from './picker-message'
import { zoomScript } from './zoom'

/*
 * 浏览器面板：标签条 + 原版工具栏（后退/前进/刷新·停止 + 地址栏 + 元素拾取）+ 当前标签的 WebView。
 * 工具栏几何照 `features/browser/src/ui/panel.tsx` 的 `auxiliary-toolbar`：高 40、左右 8、间距 4、
 * 下缘一条 dock-rule 发丝线；装载中底部一条 2pt 脉冲进度条；按钮 24 见方圆角 8，静息 .6、悬停铺
 * launcher 并提亮、按下铺 10% 墨、禁用 .3。地址栏是原文的 bare 输入：高 28、透明底、1px divider 框、
 * 12 号字、聚焦全选、失焦退回已提交 URL、回车提交（空串不导航）。
 * 标签真相与地址草稿归 BrowserRuntime（随应用存活、切坞不丢）；agent 控浏览器仍走外部 Chromium。
 */

export interface BrowserPageProps {
  readonly runtime: BrowserRuntime
  /** 页面内拾取脚本交回的元素报告；由外壳交给当前输入卡。 */
  readonly onPickElement?: (picked: PickedElementView) => void
  /** 拾取流程自身的失败提示（脚本没能注入、页面未就绪等）。 */
  readonly onReport?: (message: string, cause?: unknown) => void
}

function tint(css: string, percent: number): string {
  return `color-mix(in srgb, ${css} ${percent}%, transparent)`
}

/* 右坞工具格那一条线（与文件格、审查格同一份取色）。 */
function dockRule(): string {
  if (colorScheme() !== 'dark') return color('card-divider')
  return tint(color('foreground'), 10)
}

export function BrowserPage(props: BrowserPageProps) {
  const runtime = props.runtime
  const webview = signal<WebViewRef | null>(null)
  let addressRef: { focus(): void } | null = null
  let blurTimer: ReturnType<typeof setTimeout> | undefined
  const active = (): BrowserTab | null => runtime.active()
  const canDrive = (): boolean => {
    const tab = active()
    return tab !== null && tab.url !== ''
  }
  const picking = (): boolean => {
    const tab = active()
    return tab !== null && runtime.isPicking(tab.id)
  }

  /* 首次挂上给一枚空白标签；用户亲手关掉最后一枚后保持空态，重挂时再补一枚。 */
  let initialized = false
  effect(() => {
    if (!initialized && runtime.tabs().length === 0) {
      initialized = true
      runtime.newTab()
    }
  })

  /* 「聚焦地址栏」命令：只认新请求；输入框 ref 挂上后才能聚焦。 */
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
    /* 先等一拍：点标签条会先触发输入框失焦再触发按压，换标签要保留各标签的地址草稿；
     * 真正点到别处才退回已提交 URL。标签条在 mouseup 取消这一拍。 */
    blurTimer = setTimeout(() => {
      blurTimer = undefined
      if (runtime.activeId() !== id) return
      const current = runtime.tabs().find((row) => row.id === id)
      if (current === undefined) return
      runtime.setEditing(id, false)
      runtime.setAddress(id, current.url)
    }, 180)
  }

  const cancelBlurReset = (): void => {
    if (blurTimer === undefined) return
    clearTimeout(blurTimer)
    blurTimer = undefined
  }

  const switchTab = (id: string): void => {
    const previous = runtime.activeId()
    if (previous !== null && previous !== id) runtime.setEditing(previous, false)
    runtime.select(id)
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

  /* 缩放：nsh 没有原生 setZoomLevel，经 evaluate 写页面根 zoom；切标签/改档位/加载完成时应用。 */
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

  /* 拾取：运行时发注入/取消命令，这里交给当前 WebView；卸载时收掉拾取态（旧版面板藏起也 cancelPick）。 */
  let handledPick = runtime.pickCommand()?.seq ?? 0
  effect(() => {
    const command = runtime.pickCommand()
    if (command === null || command.seq === handledPick) return
    handledPick = command.seq
    const view = webview()
    if (view === null) {
      if (command.mode === 'start') {
        runtime.cancelPick()
        props.onReport?.('拾取没能开始', '浏览器页面还没准备好')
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
    <View testID="browser-page" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
      {/* 标签条：与终端同款的 32pt 药丸栏，每枚标签自己的标题与关闭键。 */}
      <View
        onMouseUp={cancelBlurReset}
        style={{
          height: 32,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 10,
          borderBottomWidth: hairline(),
          borderBottomColor: dockRule(),
        }}
      >
        <Each of={runtime.tabs()} key={(tab) => tab.id}>
          {(tab) => (
            <View
              testID={`browser-tab-${tab().id}`}
              role="button"
              accessibilityLabel={tab().title}
              accessibilityState={{ selected: runtime.activeId() === tab().id }}
              onPress={() => switchTab(tab().id)}
              hoverStyle={{ backgroundColor: color('dock-hover') }}
              style={{
                height: 24,
                maxWidth: 180,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                borderRadius: 6,
                backgroundColor: runtime.activeId() === tab().id ? color('control-hover') : 'transparent',
              }}
            >
              <Icon name={tab().loading ? 'LoaderCircle' : 'Globe'} color={color('muted-foreground')} size={12} />
              <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground'), numberOfLines: 1 }}>
                {tab().title}
              </Text>
              <View
                testID={`browser-close-${tab().id}`}
                role="button"
                accessibilityLabel={`关闭${tab().title}`}
                onPress={() => runtime.close(tab().id)}
                style={{ width: 14, height: 14, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="X" color={color('muted-foreground')} size={12} />
              </View>
            </View>
          )}
        </Each>
        <View style={{ flex: 1 }} />
        <View
          testID="browser-new"
          role="button"
          accessibilityLabel="新建浏览器标签页"
          onPress={() => {
            const previous = runtime.activeId()
            if (previous !== null) runtime.setEditing(previous, false)
            runtime.newTab()
          }}
          hoverStyle={{ backgroundColor: color('dock-hover') }}
          style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="Plus" color={color('muted-foreground')} size={14} />
        </View>
      </View>

      {/* 原版 auxiliary-toolbar：h-10 / gap-1 / px-2，下缘 dock-rule。 */}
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
              backgroundColor: tint(color('foreground'), 40),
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
        <Input
          testID="browser-address"
          ref={(ref) => {
            addressRef = ref
          }}
          accessibilityLabel="地址栏"
          value={active()?.address ?? ''}
          placeholder="输入网址后回车"
          selectTextOnFocus
          onChange={(event) => editAddress(event.value)}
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
            borderColor: color('divider'),
            borderRadius: points('radius-md'),
            backgroundColor: 'transparent',
            color: color('foreground'),
            fontSize: 12,
            lineHeight: 16,
            placeholderColor: tint(color('foreground'), 50),
            caretColor: color('foreground'),
            selectionColor: color('selection-background'),
          }}
          focusStyle={{ borderColor: color('divider') }}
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

      {active()?.error == null ? null : (
        <View style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: color('destructive') }}>{active()?.error ?? ''}</Text>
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
            <Icon name="Globe" color={color('foreground')} size={24} />
          </View>
          <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>浏览器</Text>
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground'), opacity: 0.5 }}>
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
    </View>
  )
}

function ToolbarButton(props: {
  readonly testID: string
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly label: string
  readonly disabled?: boolean
  readonly pressed?: boolean
  /** 原版拾取钮的 hover/按下文字染主色（aria-pressed:text-primary）。 */
  readonly accent?: boolean
  readonly onPress: () => void
}) {
  const hovered = signal(false)
  const disabled = () => props.disabled === true
  const pressed = () => props.pressed === true
  const opacity = () => (disabled() ? 0.3 : pressed() ? 1 : 0.6)
  const background = () => (pressed() ? tint(color('foreground'), 10) : 'transparent')
  const iconColor = () =>
    props.accent === true && !disabled() && (pressed() || hovered()) ? color('primary') : color('foreground')
  return (
    <View
      testID={props.testID}
      role="button"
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
          : { backgroundColor: pressed() ? tint(color('foreground'), 10) : color('launcher'), opacity: 1 }
      }
      style={{
        width: 24,
        height: 24,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 8,
        backgroundColor: background(),
        opacity: opacity(),
        cursor: disabled() ? 'auto' : 'pointer',
      }}
    >
      <Icon name={props.icon} color={iconColor()} size={16} />
    </View>
  )
}
