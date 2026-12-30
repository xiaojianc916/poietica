import { Icon, SIDEBAR_ROW } from '@poietica/design-system'
import {
  batch,
  effect,
  type JSX,
  LayoutAnimation,
  type LayoutAnimationConfig,
  PanResponder,
  pixelRatio,
  reduceMotion,
  signal,
  token,
  View,
} from 'nsh'
import { TitleBar } from 'nsh/base'
import { Button } from 'nsh-ui'

const SIDEBAR_MIN = 220
const SIDEBAR_MAX = 360
const DOCK_MIN = 320
const DOCK_MAX = 800
const MAIN_MIN = 360
const DEFAULT_SIDEBAR = 280
const DEFAULT_DOCK = 560

/** 应用自绘标题栏的高度；与 nsh.json 的 window.titleBar.height 一致，窗口属性也用它。 */
export const CHROME_HEIGHT = 36
const CARD_GAP = 8
const CARD_RADIUS = 16

const LAYOUT: LayoutAnimationConfig = {
  duration: 220,
  update: { type: 'bezier', bezier: [0.2, 0, 0, 1] },
}

const SPLITTER_HIT = 8
const SPLITTER_HOVER_DELAY = 50

const fit = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

/* 抓手与命中区都落在设备像素上：分数长度在 150%/200% 缩放下会铺开成 3 像素，并随侧栏宽度在 2 与 3 像素之间跳变。 */
const snapToPixel = (points: number): number => Math.round(points * pixelRatio()) / pixelRatio()

/* 发丝线宽 1pt，取整到设备像素且最粗 2 像素。 */
const gripWidth = (): number => Math.min(2, Math.max(1, Math.round(pixelRatio()))) / pixelRatio()
const gripLeft = (): number => snapToPixel((SPLITTER_HIT - gripWidth()) / 2)

function animateLayout(update: () => void): void {
  if (!reduceMotion()) LayoutAnimation.configureNext(LAYOUT)
  update()
}

export interface WindowShellProps {
  readonly sidebar: JSX.Element
  readonly main: JSX.Element
  readonly dock: JSX.Element
  readonly dockOpen?: boolean
  readonly dockFullscreen?: boolean
  readonly onCloseDock?: () => void
  readonly sidebarOpen?: boolean
  readonly onToggleSidebar?: () => void
  readonly dockToggle?: boolean
  readonly onToggleDock?: () => void
  readonly onPointerMove?: (point: { readonly x: number; readonly y: number }) => void
  readonly onPointerLeave?: () => void
}

export function WindowShell(props: WindowShellProps) {
  const sidebarOpen = signal(props.sidebarOpen ?? true)
  const dockOpen = signal(props.dockOpen ?? false)
  const sidebarIntent = signal(DEFAULT_SIDEBAR)
  const dockIntent = signal(DEFAULT_DOCK)
  const sidebarProgress = signal(sidebarOpen() ? 1 : 0)
  const dockProgress = signal(dockOpen() ? 1 : 0)
  const viewport = signal(0)
  const dragging = signal<'sidebar' | 'dock' | null>(null)

  const room = (): number => (viewport() <= 0 ? Number.POSITIVE_INFINITY : viewport() - MAIN_MIN)
  const sidebarCap = (): number => fit(room() - (dockOpen() ? DOCK_MIN : 0), SIDEBAR_MIN, SIDEBAR_MAX)
  const dockCap = (): number => fit(room() - sidebarColumn(), DOCK_MIN, DOCK_MAX)
  const sidebarSize = (): number => fit(sidebarIntent(), SIDEBAR_MIN, sidebarCap())
  const dockSize = (): number =>
    props.dockFullscreen === true
      ? Math.max(DOCK_MIN, viewport() - sidebarColumn())
      : fit(dockIntent(), DOCK_MIN, dockCap())

  const sidebarColumn = (): number => sidebarSize() * sidebarProgress()
  const dockColumn = (): number => dockSize() * dockProgress()

  const setSidebarWidth = (px: number): void => {
    const next = fit(px, SIDEBAR_MIN, sidebarCap())
    sidebarIntent.set(next)
    if (sidebarOpen()) sidebarProgress.set(1)
  }

  const setDockWidth = (px: number): void => {
    dockIntent.set(fit(px, DOCK_MIN, dockCap()))
    if (dockOpen()) dockProgress.set(1)
  }

  const toggleSidebar = (): void => {
    const open = !sidebarOpen()
    animateLayout(() =>
      batch(() => {
        sidebarOpen.set(open)
        sidebarProgress.set(open ? 1 : 0)
      }),
    )
    props.onToggleSidebar?.()
  }

  const closeDock = (): void => {
    if (!dockOpen()) return
    animateLayout(() =>
      batch(() => {
        dockOpen.set(false)
        dockProgress.set(0)
      }),
    )
    props.onCloseDock?.()
  }

  let shownDock = props.dockOpen === true
  let shownFullscreen = props.dockFullscreen === true
  effect(() => {
    const open = props.dockOpen === true
    const fullscreen = props.dockFullscreen === true
    if (open === shownDock && fullscreen === shownFullscreen) return
    shownDock = open
    shownFullscreen = fullscreen
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      animateLayout(() =>
        batch(() => {
          dockOpen.set(open)
          dockProgress.set(open ? 1 : 0)
        }),
      )
    })
    return () => {
      active = false
    }
  })

  let shownSidebar = props.sidebarOpen ?? true
  effect(() => {
    const open = props.sidebarOpen ?? true
    if (open === shownSidebar) return
    shownSidebar = open
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      animateLayout(() =>
        batch(() => {
          sidebarOpen.set(open)
          sidebarProgress.set(open ? 1 : 0)
        }),
      )
    })
    return () => {
      active = false
    }
  })

  return (
    <View
      testID="window-root"
      class="font-sans"
      onLayout={(event) => viewport.set(event.bounds.size.width)}
      onMouseMove={(event) => props.onPointerMove?.(event.pagePosition)}
      onMouseLeave={() => props.onPointerLeave?.()}
      style={{ flex: 1, backgroundColor: token('chrome') }}
    >
      <TitleBar
        testID="chrome"
        style={{ height: CHROME_HEIGHT, flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}
      >
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          testID="sidebar-toggle"
          accessibilityLabel={sidebarOpen() ? '收起侧边栏' : '展开侧边栏'}
          class="h-auto rounded-lg p-0 font-normal corner-squircle"
          style={{
            width: SIDEBAR_ROW.height,
            height: SIDEBAR_ROW.height,
            marginLeft: SIDEBAR_ROW.inset,
            flexShrink: 0,
          }}
          hoverStyle={{ backgroundColor: token('sidebar-accent') }}
          activeStyle={{ backgroundColor: token('control-hover') }}
          onPress={toggleSidebar}
        >
          <Icon name="Sidebar" color={token('muted-foreground')} size={SIDEBAR_ROW.icon} />
        </Button>
      </TitleBar>

      <View style={{ flex: 1, flexDirection: 'row', minHeight: 0 }}>
        <View
          testID="sidebar"
          style={{
            position: 'relative',
            width: sidebarColumn(),
            flexShrink: 0,
            minWidth: 0,
            backgroundColor: token('chrome'),
          }}
        >
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              flexDirection: 'row',
              overflow: 'hidden',
            }}
          >
            <View style={{ width: sidebarSize(), height: '100%', flexShrink: 0, overflow: 'hidden' }}>
              {props.sidebar}
            </View>
          </View>
        </View>

        <View
          testID="main-column"
          style={{ position: 'relative', flex: 1, minWidth: 0, marginLeft: CARD_GAP * (1 - sidebarProgress()) }}
        >
          <View
            testID="main-panel"
            style={{
              flex: 1,
              marginRight: CARD_GAP,
              marginBottom: CARD_GAP,
              borderRadius: token('radius-xl'),
              borderCurve: 'continuous',
              overflow: 'hidden',
              backgroundColor: token('background'),
            }}
          >
            {props.main}
          </View>
        </View>

        <View
          testID="dock-column"
          style={{
            position: 'relative',
            width: dockColumn(),
            flexShrink: 0,
            minWidth: 0,
            backgroundColor: token('chrome'),
          }}
        >
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              flexDirection: 'row',
              justifyContent: 'flex-end',
              overflow: 'hidden',
            }}
          >
            <View
              testID="dock-panel"
              style={{
                width: Math.max(0, dockSize() - CARD_GAP),
                alignSelf: 'stretch',
                flexShrink: 0,
                marginRight: CARD_GAP,
                marginBottom: CARD_GAP,
                borderRadius: token('radius-xl'),
                borderCurve: 'continuous',
                overflow: 'hidden',
                backgroundColor: token('background'),
              }}
            >
              {props.dock}
            </View>
          </View>
        </View>

        <If when={sidebarOpen()}>
          <Splitter
            active={() => dragging() === 'sidebar'}
            label="调整侧边栏宽度"
            max={sidebarCap}
            min={() => SIDEBAR_MIN}
            onActiveChange={(active) => dragging.set(active ? 'sidebar' : null)}
            onCollapse={toggleSidebar}
            onResize={setSidebarWidth}
            offset={() => sidebarColumn() - SPLITTER_HIT / 2}
            side="end"
            value={sidebarSize}
          />
        </If>
        <If when={dockOpen() && props.dockFullscreen !== true}>
          <Splitter
            active={() => dragging() === 'dock'}
            label="调整辅助面板宽度"
            max={dockCap}
            min={() => DOCK_MIN}
            onActiveChange={(active) => dragging.set(active ? 'dock' : null)}
            onCollapse={closeDock}
            onResize={setDockWidth}
            offset={() => viewport() - dockColumn() - CARD_GAP / 2 - SPLITTER_HIT / 2}
            side="start"
            value={dockSize}
          />
        </If>
      </View>

      <If when={props.dockToggle === true && props.dockFullscreen !== true}>
        <View style={{ position: 'absolute', top: CHROME_HEIGHT + CARD_GAP, right: CARD_GAP + CARD_RADIUS, zIndex: 3 }}>
          <DockToggle
            open={dockOpen()}
            onToggle={() => {
              const next = !dockOpen()
              animateLayout(() =>
                batch(() => {
                  dockOpen.set(next)
                  dockProgress.set(next ? 1 : 0)
                }),
              )
              props.onToggleDock?.()
            }}
          />
        </View>
      </If>
      <ResizeEdges />
    </View>
  )
}

function Splitter(props: {
  readonly side: 'start' | 'end'
  readonly label: string
  readonly value: () => number
  readonly min: () => number
  readonly max: () => number
  readonly offset: () => number
  readonly active: () => boolean
  readonly onActiveChange: (active: boolean) => void
  readonly onResize: (px: number) => void
  readonly onCollapse: () => void
}) {
  const hovering = signal(false)
  let timer: number | undefined
  let startWidth = 0

  effect(() => () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  })

  const show = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => hovering.set(true), SPLITTER_HOVER_DELAY)
  }
  const hide = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    hovering.set(false)
  }

  const grow = props.side === 'start' ? -1 : 1
  const clamp = (px: number): number => Math.max(props.min(), Math.min(props.max(), Math.round(px)))

  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      startWidth = props.value()
      props.onActiveChange(true)
    },
    onPanResponderMove: (_event, gesture) => {
      props.onResize(clamp(startWidth + grow * gesture.dx))
    },
    onPanResponderRelease: () => props.onActiveChange(false),
    onPanResponderTerminate: () => props.onActiveChange(false),
  })

  const keyDown = (key: string, shift: boolean): void => {
    const step = shift ? 64 : 16
    if (key === 'ArrowLeft') props.onResize(clamp(props.value() - step))
    else if (key === 'ArrowRight') props.onResize(clamp(props.value() + step))
    else if (key === 'Home') props.onResize(clamp(props.min()))
    else if (key === 'End') props.onResize(clamp(props.max()))
  }

  return (
    <View
      testID={`splitter-${props.side}`}
      role="button"
      accessibilityLabel={props.label}
      focusable
      onKeyDown={(event) => keyDown(event.key, event.modifiers.shift)}
      onMouseEnter={show}
      onMouseLeave={hide}
      onPress={(event) => {
        if (event.clickCount === 2) props.onCollapse()
      }}
      focusVisibleStyle={{ boxShadow: `inset 0 0 0 2px ${token('ring')}` }}
      {...pan.panHandlers}
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: snapToPixel(props.offset()),
        width: SPLITTER_HIT,
        zIndex: 40,
        justifyContent: 'center',
        cursor: 'col-resize',
      }}
    >
      <View
        style={{
          alignSelf: 'flex-start',
          marginLeft: gripLeft(),
          width: gripWidth(),
          height: '88%',
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundImage: `linear-gradient(to bottom, transparent, ${gripColor()}, transparent)`,
          opacity: hovering() || props.active() ? 1 : 0,
          transitionProperty: 'opacity',
          transitionDuration: reduceMotion() ? 0 : 110,
          transitionDelay: reduceMotion() ? 0 : hovering() ? SPLITTER_HOVER_DELAY : 0,
        }}
      />
    </View>
  )
}

function gripColor(): string {
  return `color-mix(in oklab, ${token('foreground')} 22%, ${token('divider')})`
}

function DockToggle(props: { readonly open: boolean; readonly onToggle: () => void }) {
  const hovering = signal(false)
  const lit = (): boolean => hovering() || props.open
  return (
    <Button
      variant="ghost"
      size="sm"
      iconOnly
      testID="thread-dock-toggle"
      accessibilityLabel={props.open ? '收起辅助面板' : '打开辅助面板'}
      expanded={props.open}
      class="rounded-md p-0 font-normal corner-squircle"
      style={{ width: 24, height: 24, opacity: lit() ? 1 : 0.6 }}
      onPress={props.onToggle}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: token('control-hover') }}
    >
      <Icon name="PanelRight" color={lit() ? token('foreground') : token('muted-foreground')} />
    </Button>
  )
}

function ResizeEdges() {
  const edges = [
    ['top', { left: 8, right: 8, top: 0, height: 4 }],
    ['bottom', { left: 8, right: 8, bottom: 0, height: 4 }],
    ['left', { left: 0, top: 8, bottom: 8, width: 4 }],
    ['right', { right: 0, top: 8, bottom: 8, width: 4 }],
  ] as const

  return (
    <Each of={edges} key={(item) => item[0]}>
      {(item) => (
        <View
          desktop={{ windowResize: item()[0] }}
          style={{ position: 'absolute', ...(item()[1] as Record<string, number>) }}
        />
      )}
    </Each>
  )
}
