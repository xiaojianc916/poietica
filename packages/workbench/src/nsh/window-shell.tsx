import { color, Icon, points } from '@poietica/design-system/nsh'
import { effect, type JSX, PanResponder, reduceMotion, signal, View } from 'nsh'
import { currentWindow, type WindowRef } from 'nsh/desktop'

/*
 * 窗口外壳：36pt 自绘顶栏、三列栅格（侧栏 / 主区 / 右坞）。
 *
 * 几何与开合照 Electron 的 workspace-shell（packages/workbench/src/styles.css、layout.ts，
 * 以及 packages/ui-kernel/src/services/layout.ts 的 LAYOUT_LIMITS / resolveLayoutGeometry）：
 * 侧栏 220–360、右坞 320–800、主列地板 360；放不下时右坞先让、侧栏再让。
 *
 * 开合补间只推一个 0..1 的进度值，列宽 = 有效宽度 × 进度 —— 宽度本身是派生量，
 * 窗口改尺寸、另一侧开合都不会打断正在跑的补间（早先直接补间列宽，几何 effect 每帧把它拍回去，
 * 表现出来就是关的时候抖一下、开的时候直接没有动画）。
 *
 * 收起 = 列宽到 0，内容仍按原宽排、被自己那一列裁掉：侧栏裁右边（远离主区的一端），
 * 右坞裁左边 —— 与 DOM 的 region-clip 同一条规则。
 */

/* 与 ui-kernel 的 LAYOUT_LIMITS 同值：外壳只画，边界仍以那一份为准。 */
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

/* 布局时间轴：WORKSPACE_LAYOUT.motion 的 0.22s / cubic-bezier(0.2, 0, 0, 1)。 */
const LAYOUT_DURATION = 220
const LAYOUT_BEZIER: readonly [number, number, number, number] = [0.2, 0, 0, 1]

/* 分隔条：8pt 命中区骑在边界上（各探 4pt），1.5pt 抓手悬停 50ms 后浮现。 */
const SPLITTER_HIT = 8
const SPLITTER_GRIP = 1.5
const SPLITTER_HOVER_DELAY = 50

const fit = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

/*
 * cubic-bezier 求值：x 走时间、y 走值，按 x 二分反解 t 再取 y。
 * 与原版 CSS 过渡同一条曲线，补间中途的形状才对得上。
 */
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
  /** 右坞内容：给了才画这一列；dockOpen 收起时仍挂载，只是被裁掉。 */
  readonly dock?: JSX.Element
  readonly dockOpen?: boolean
  /** 坞全屏：铺满主列那一格（标签条右让位同时收回）。 */
  readonly dockFullscreen?: boolean
  /** 收起右坞（分隔条双击与坞头那枚 × 都走这里）。 */
  readonly onCloseDock?: () => void
  readonly sidebarOpen?: boolean
  readonly onToggleSidebar?: () => void
  /**
   * 主区卡片右上角那枚「开/收辅助面板」开关：由外壳按栅格钉住（DOM 的
   * .workspace-shell__conversation-control[data-slot='main']），不归页面头。给了才画。
   */
  readonly dockToggle?: boolean
  readonly onToggleDock?: () => void
}

export function WindowShell(props: WindowShellProps) {
  const win: WindowRef = currentWindow()

  const sidebarOpen = signal(props.sidebarOpen ?? true)
  const dockOpen = signal(props.dockOpen ?? false)
  /* 拖出来的意图宽度：放不下时只让位、不改写它，窗口变宽原样回来。 */
  const sidebarIntent = signal(DEFAULT_SIDEBAR)
  const dockIntent = signal(DEFAULT_DOCK)
  /* 开合进度：0 = 收起，1 = 展开。补间只推这两个值。 */
  const sidebarProgress = signal(sidebarOpen() ? 1 : 0)
  const dockProgress = signal(dockOpen() ? 1 : 0)
  const viewport = signal(0)
  const dragging = signal<'sidebar' | 'dock' | null>(null)

  /* 两侧各一个补间句柄：一侧的补间不打断另一侧。 */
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

  /* 有效几何：与 resolveLayoutGeometry 同一条让位次序。全屏时坞铺满主列那一格。 */
  const room = (): number => (viewport() <= 0 ? Number.POSITIVE_INFINITY : viewport() - MAIN_MIN)
  const sidebarCap = (): number => fit(room() - (dockOpen() ? DOCK_MIN : 0), SIDEBAR_MIN, SIDEBAR_MAX)
  const dockCap = (): number => fit(room() - sidebarColumn(), DOCK_MIN, DOCK_MAX)
  const sidebarSize = (): number => fit(sidebarIntent(), SIDEBAR_MIN, sidebarCap())
  const dockSize = (): number =>
    props.dockFullscreen === true
      ? Math.max(DOCK_MIN, viewport() - sidebarColumn())
      : fit(dockIntent(), DOCK_MIN, dockCap())

  /* 列宽 = 有效宽度 × 进度；收起期间内容宽仍是有效宽度（内容不重排）。 */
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

  /* 外部开合与全屏进出（对话头那枚按钮、坞标签条的全屏键）：进度跟着补间。 */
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
        {/* 侧栏区：列宽按进度收放，内容按有效宽度贴左排、右边被裁。 */}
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

        {/* 侧栏收起时补左缝：主区贴窗口左缘，不留就三面有缝（DOM 的 padding-inline-start）。 */}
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

        {/* 右坞：内容宽 = 有效宽度 − 卡片留白，贴右排，左边被裁。 */}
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

        {/*
         * 两条分隔条都挂在整行容器上：命中区以列边界为中心（各探 4pt），不会伸到父盒子外被裁。
         * 它们在栅格之后画，压在两侧内容之上，指针落在边界正中间时收到的是分隔条。
         * 只在对应那一侧展开时才有分隔条（DOM 的 `isDocked ? <RegionSplitter/> : null`）：
         * 收起的一侧没有可拖的边界，留着它反而会在窗口左/右缘凭空冒出一条抓手。
         */}
        <If when={sidebarOpen()}>
          <Splitter
            active={() => dragging() === 'sidebar'}
            label="调整侧边栏宽度"
            max={sidebarCap}
            min={() => SIDEBAR_MIN}
            onActiveChange={(active) => dragging.set(active ? 'sidebar' : null)}
            onCollapse={toggleSidebar}
            onResize={setSidebarWidth}
            /* 骑在侧栏列与主区卡片之间那道 8pt 缝的正中。 */
            offset={() => sidebarColumn() + CARD_GAP / 2 - SPLITTER_HIT / 2}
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
            /* 骑在主区卡片右缘与坞列左缘那道 8pt 缝的正中（DOM 的 margin-inline-end: gap / 2）。 */
            offset={() => viewport() - dockColumn() - CARD_GAP / 2 - SPLITTER_HIT / 2}
            side="start"
            value={dockSize}
          />
        </If>
      </View>

      {/*
       * 辅助面板开关：栅格家具（DOM 的 mainControls `slot: 'window'`）—— 跨整行、靠右对齐、
       * 距上缘 8、距右缘 = 卡片留白 + 圆角半径 = 24。**位置固定，不随坞开合移动**：
       * 坞收起时它落在主区卡片右上角，坞打开时落在坞卡片右上角（两张卡片右缘同一条线）。
       * 全屏时外壳把这一枚收走。
       */}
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

/*
 * 分隔条：8pt 命中区骑在列边界上（左右各探 4pt），里面那 1.5pt 抓手悬停 50ms 后才浮现
 * （擦边划过不闪），拖拽中立刻亮。双击收合该列；方向键 16 / Shift 64 微调，Home / End 到两端。
 */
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

  /* 贴左的区域向右拖变宽，贴右的向左拖变宽。 */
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

/* 抓手色：前景 22% 混进分隔线 —— 与 styles.css 的 --workspace-divider-grip 同一条公式。 */
function gripColor(): string {
  return `color-mix(in oklab, ${color('foreground')} 22%, ${color('divider')})`
}

/*
 * 辅助面板开关本体（DOM 的 conversation-controls.tsx）：24 见方、圆角 md，
 * 静息六成不透明 + 弱化字色；悬停铺 control-hover、回到全不透明并把字色提到前景。
 */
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
  const hover = isClose ? { backgroundColor: '#c42b1c' } : { backgroundColor: windowHover() }
  const active = isClose ? { backgroundColor: '#b3251a' } : { backgroundColor: windowActive() }
  return (
    <View
      testID={`window-${props.id}`}
      desktop={{ windowDrag: false }}
      onPress={press}
      hoverStyle={hover}
      activeStyle={active}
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

/* 窗口控制键的悬停墨：前景 5% / 9%（apps/desktop/src/renderer/styles.css 的同一条公式）。 */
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
