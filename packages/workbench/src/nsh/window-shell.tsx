import { color, Icon, points } from '@poietica/design-system/nsh'
import { type JSX, signal, View } from 'nsh'
import { currentWindow, type WindowRef } from 'nsh/desktop'

/*
 * 窗口外壳：36pt 自绘顶栏、三列栅格（侧栏 / 主区 / 右坞）。
 * 几何与 Electron 基线已在 M0 对到 0 像素；这里只把内容换成真实界面。
 */

/* 窗口外壳几何：M0 已与 Electron 基线对到 0 像素。 */
const CHROME_HEIGHT = 36
const CARD_GAP = 8
const CARD_RADIUS = 16
const SIDEBAR_WIDTH = 280
const TOGGLE_SIZE = 24
const TOGGLE_LEAD = 8
const TOGGLE_GAP = 4
const WINDOW_MIN_WIDTH = 44
const WINDOW_CLOSE_WIDTH = 48
const WINDOW_CONTROL_HOVER = '#e8e8e8'
const WINDOW_CONTROL_ACTIVE = '#dfdfdf'
const WINDOW_CLOSE_HOVER = '#c42b1c'
const WINDOW_CLOSE_ACTIVE = '#b3251a'
const DOCK_WIDTH = 560

export interface WindowShellProps {
  sidebar: JSX.Element
  main: JSX.Element
  /** 右坞：给了就在主区右侧按 dockWidth 画一张独立的卡片（默认 560）。 */
  dock?: JSX.Element
  dockWidth?: number
}

export function WindowShell(props: WindowShellProps) {
  const win: WindowRef = currentWindow()
  const sidebarOpen = signal(true)

  return (
    <View testID="window-root" class="font-sans" style={{ flex: 1, backgroundColor: color('chrome') }}>
      <View
        testID="chrome"
        style={{ height: CHROME_HEIGHT, flexDirection: 'row', alignItems: 'stretch', flexShrink: 0 }}
      >
        <View desktop={{ windowDrag: true }} style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
          <View
            testID="sidebar-toggle"
            desktop={{ windowDrag: false }}
            onPress={() => sidebarOpen.update((open) => !open)}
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
        {sidebarOpen() ? (
          <View testID="sidebar" style={{ width: SIDEBAR_WIDTH, flexShrink: 0, backgroundColor: color('chrome') }}>
            {props.sidebar}
          </View>
        ) : null}
        <View testID="main-column" style={{ flex: 1, minWidth: 0, marginLeft: sidebarOpen() ? 0 : CARD_GAP }}>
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
        {props.dock === undefined ? null : (
          <View testID="dock-column" style={{ width: props.dockWidth ?? DOCK_WIDTH, flexShrink: 0, minWidth: 0 }}>
            <View
              testID="dock-panel"
              style={{
                flex: 1,
                marginRight: CARD_GAP,
                marginBottom: CARD_GAP,
                borderRadius: CARD_RADIUS,
                overflow: 'hidden',
                backgroundColor: color('background'),
              }}
            >
              {props.dock}
            </View>
          </View>
        )}
      </View>
      <ResizeEdges />
    </View>
  )
}

function WindowButton(props: { id: 'minimize' | 'maximize' | 'close'; win: WindowRef }) {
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
      hoverStyle={isClose ? { backgroundColor: WINDOW_CLOSE_HOVER } : { backgroundColor: WINDOW_CONTROL_HOVER }}
      activeStyle={isClose ? { backgroundColor: WINDOW_CLOSE_ACTIVE } : { backgroundColor: WINDOW_CONTROL_ACTIVE }}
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
