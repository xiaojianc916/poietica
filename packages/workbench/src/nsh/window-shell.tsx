import { color, Icon, points } from '@poietica/design-system/nsh'
import { effect, type JSX, PanResponder, reduceMotion, signal, View } from 'nsh'
import { currentWindow, type WindowRef } from 'nsh/desktop'

const SIDEBAR_MIN = 220
const SIDEBAR_MAX = 360
const DOCK_MIN = 320
const DOCK_MAX = 800
const MAIN_MIN = 360
const DEFAULT_SIDEBAR = 280
const DEFAULT_DOCK = 560

const CHROME_HEIGHT = 36
const CARD_GAP = 8
const CARD_RADIUS = 16
const TOGGLE_SIZE = 24
const TOGGLE_LEAD = 8
const TOGGLE_GAP = 4
const CARD_CONTROL = 24
const WINDOW_MIN_WIDTH = 44
const WINDOW_CLOSE_WIDTH = 48

const LAYOUT_DURATION = 220
const LAYOUT_BEZIER: readonly [number, number, number, number] = [0.2, 0, 0, 1]

const SPLITTER_HIT = 8
const SPLITTER_GRIP = 1.5
const SPLITTER_HOVER_DELAY = 50

const fit = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

function cubicBezier(progress: number, [x1, y1, x2, y2]: readonly [number, number, number, number]): number {
  const curve = (a: number, b: number, t: number): number => {
    const inv = 1 - t
    return 3 * inv * inv * t * a + 3 * inv * t * t * b + t * t * t
  }
  let low = 0
  let high = 1
  let t = progress
  for (let step = 0; step < 14; step += 1) {
    if (Math.abs(curve(x1, x2, t) - progress) < 1e-4) break
    if (curve(x1, x2, t) < progress) low = t
    else high = t
    t = (low + high) / 2
  }
  return curve(y1, y2, t)
}

export interface WindowShellProps {
  readonly sidebar: JSX.Element
  readonly main: JSX.Element
  readonly dock?: JSX.Element
  readonly dockOpen?: boolean
  readonly dockFullscreen?: boolean
  readonly onCloseDock?: () => void
  readonly sidebarOpen?: boolean
  readonly onToggleSidebar?: () => void
  readonly dockToggle?: boolean
  readonly onToggleDock?: () => void
}

export function WindowShell(props: WindowShellProps) {
  const win: WindowRef = currentWindow()

  const sidebarOpen = signal(props.sidebarOpen ?? true)
  const dockOpen = signal(props.dockOpen ?? false)
  const sidebarIntent = signal(DEFAULT_SIDEBAR)
  const dockIntent = signal(DEFAULT_DOCK)
  const sidebarProgress = signal(sidebarOpen() ? 1 : 0)
  const dockProgress = signal(dockOpen() ? 1 : 0)
  const viewport = signal(0)
  const dragging = signal<'sidebar' | 'dock' | null>(null)

  const frames: Record<'sidebar' | 'dock', number> = { sidebar: 0, dock: 0 }
  const tween = (region: 'sidebar' | 'dock', write: (value: number) => void, to: number): void => {
    const running = frames[region]
    if (running !== 0) {
      cancelAnimationFrame(running)
      frames[region] = 0
    }
    const from = region === 'sidebar' ? sidebarProgress() : dockProgress()
    if (from === to || reduceMotion()) {
      write(to)
      return
    }
    const start = Date.now()
    const step = (): void => {
      const progress = Math.min(1, (Date.now() - start) / LAYOUT_DURATION)
      write(from + (to - from) * cubicBezier(progress, LAYOUT_BEZIER))
      frames[region] = progress < 1 ? requestAnimationFrame(step) : 0
    }
    frames[region] = requestAnimationFrame(step)
  }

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
    sidebarOpen.set(open)
    props.onToggleSidebar?.()
    tween('sidebar', (value) => sidebarProgress.set(value), open ? 1 : 0)
  }

  const closeDock = (): void => {
    if (!dockOpen()) return
    dockOpen.set(false)
    props.onCloseDock?.()
    tween('dock', (value) => dockProgress.set(value), 0)
  }

  let shownDock = props.dockOpen === true
  let shownFullscreen = props.dockFullscreen === true
  effect(() => {
    const open = props.dockOpen === true
    const fullscreen = props.dockFullscreen === true
    if (open === shownDock && fullscreen === shownFullscreen) return
    shownDock = open
    shownFullscreen = fullscreen
    dockOpen.set(open)
    tween('dock', (value) => dockProgress.set(value), open ? 1 : 0)
  })

  let shownSidebar = props.sidebarOpen ?? true
  effect(() => {
    const open = props.sidebarOpen ?? true
    if (open === shownSidebar) return
    shownSidebar = open
    sidebarOpen.set(open)
    tween('sidebar', (value) => sidebarProgress.set(value), open ? 1 : 0)
  })

  return (
    <View
      testID="window-root"
      class="font-sans"
      onLayout={(event) => viewport.set(event.bounds.size.width)}
      style={{ flex: 1, backgroundColor: color('chrome') }}
    >
      <View
        testID="chrome"
        style={{ height: CHROME_HEIGHT, flexDirection: 'row', alignItems: 'stretch', flexShrink: 0 }}
      >
        <View desktop={{ windowDrag: true }} style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
          <View
            testID="sidebar-toggle"
            desktop={{ windowDrag: false }}
            role="button"
            accessibilityLabel={sidebarOpen() ? '收起侧边栏' : '展开侧边栏'}
            onPress={toggleSidebar}
            hoverStyle={{ backgroundColor: color('sidebar-accent') }}
            activeStyle={{ backgroundColor: color('control-hover') }}
            style={{
              width: TOGGLE_SIZE,
              height: TOGGLE_SIZE,
              marginLeft: TOGGLE_LEAD,
              marginRight: TOGGLE_GAP,
              borderRadius: points('radius-md'),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="PanelLeft" color={color('muted-foreground')} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexShrink: 0 }}>
          <WindowButton id="minimize" win={win} />
          <WindowButton id="maximize" win={win} />
          <WindowButton id="close" win={win} />
        </View>
      </View>

      <View style={{ flex: 1, flexDirection: 'row', minHeight: 0 }}>
        <View
          testID="sidebar"
          style={{
            position: 'relative',
            width: sidebarColumn(),
            flexShrink: 0,
            minWidth: 0,
            backgroundColor: color('chrome'),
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
              borderRadius: CARD_RADIUS,
              overflow: 'hidden',
              backgroundColor: color('background'),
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
            backgroundColor: color('chrome'),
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
            {props.dock === undefined ? null : (
              <View
                testID="dock-panel"
                style={{
                  width: Math.max(0, dockSize() - CARD_GAP),
                  height: '100%',
                  flexShrink: 0,
                  marginRight: CARD_GAP,
                  marginBottom: CARD_GAP,
                  borderRadius: CARD_RADIUS,
                  overflow: 'hidden',
                  backgroundColor: color('background'),
                }}
              >
                {props.dock}
              </View>
            )}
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
              dockOpen.set(next)
              props.onToggleDock?.()
              tween('dock', (value) => dockProgress.set(value), next ? 1 : 0)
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
      {...pan.panHandlers}
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: props.offset(),
        width: SPLITTER_HIT,
        zIndex: 40,
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'col-resize',
      }}
    >
      <View
        style={{
          width: SPLITTER_GRIP,
          height: '88%',
          borderRadius: SPLITTER_GRIP,
          backgroundImage: `linear-gradient(to bottom, transparent, ${gripColor()}, transparent)`,
          opacity: hovering() || props.active() ? 1 : 0,
          transitionProperty: 'opacity',
          transitionDuration: 110,
          transitionDelay: hovering() ? SPLITTER_HOVER_DELAY : 0,
        }}
      />
    </View>
  )
}

function gripColor(): string {
  return `color-mix(in oklab, ${color('foreground')} 22%, ${color('divider')})`
}

function DockToggle(props: { readonly open: boolean; readonly onToggle: () => void }) {
  const hovering = signal(false)
  const lit = (): boolean => hovering() || props.open
  return (
    <View
      testID="thread-dock-toggle"
      role="button"
      accessibilityLabel={props.open ? '收起辅助面板' : '打开辅助面板'}
      accessibilityState={{ expanded: props.open }}
      onPress={props.onToggle}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: color('control-hover') }}
      style={{
        width: CARD_CONTROL,
        height: CARD_CONTROL,
        borderRadius: points('radius-md'),
        alignItems: 'center',
        justifyContent: 'center',
        opacity: lit() ? 1 : 0.6,
      }}
    >
      <Icon name="PanelRight" color={lit() ? color('foreground') : color('muted-foreground')} />
    </View>
  )
}

function WindowButton(props: { readonly id: 'minimize' | 'maximize' | 'close'; readonly win: WindowRef }) {
  const isClose = props.id === 'close'
  const maximized = () => props.win.state()?.mode === 'maximized'
  const press = () => {
    if (props.id === 'minimize') props.win.minimize()
    else if (props.id === 'close') props.win.close()
    else props.win.setMode(maximized() ? 'normal' : 'maximized')
  }
  return (
    <View
      testID={`window-${props.id}`}
      desktop={{ windowDrag: false }}
      onPress={press}
      hoverStyle={{ backgroundColor: isClose ? '#c42b1c' : windowHover() }}
      activeStyle={{ backgroundColor: isClose ? '#b3251a' : windowActive() }}
      style={{
        width: isClose ? WINDOW_CLOSE_WIDTH : WINDOW_MIN_WIDTH,
        height: CHROME_HEIGHT,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon
        name={props.id === 'minimize' ? 'Minus' : props.id === 'maximize' ? (maximized() ? 'Copy' : 'Square') : 'X'}
        color={color('muted-foreground')}
      />
    </View>
  )
}

function windowHover(): string {
  return `color-mix(in srgb, ${color('foreground')} 5%, transparent)`
}

function windowActive(): string {
  return `color-mix(in srgb, ${color('foreground')} 9%, transparent)`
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
