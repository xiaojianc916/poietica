import { Text, View } from 'nsh'
import { currentWindow, type WindowRef } from 'nsh/desktop'
import { color, points, shadow } from '../theme'
import { Icon } from '../ui/icon'
import { GEOMETRY } from './tokens'

const { chromeHeight, cardGap, cardRadius, sidebarWidth, toggleSize, toggleLead, toggleGap } = GEOMETRY

/* 桌面平台令牌，M1 暂留在外壳（不属于共享设计系统的主题语义色）。 */
const WINDOW_CONTROL_HOVER = '#e8e8e8'
const WINDOW_CONTROL_ACTIVE = '#dfdfdf'
const WINDOW_CLOSE_HOVER = '#c42b1c'
const WINDOW_CLOSE_ACTIVE = '#b3251a'

export function ChromeSpike() {
  const win: WindowRef = currentWindow()

  return (
    <View testID="window-root" class="font-sans" style={{ flex: 1, backgroundColor: color('chrome') }}>
      <Chrome win={win} />
      <View style={{ flex: 1, flexDirection: 'row', minHeight: 0 }}>
        <View testID="sidebar" style={{ width: sidebarWidth, flexShrink: 0, backgroundColor: color('chrome') }}>
          <SidebarSpike />
        </View>
        <View testID="main-column" style={{ flex: 1, minWidth: 0 }}>
          <View
            testID="main-panel"
            style={{
              flex: 1,
              marginRight: cardGap,
              marginBottom: cardGap,
              borderRadius: cardRadius,
              overflow: 'hidden',
              backgroundColor: color('background'),
            }}
          >
            <GallerySpike />
          </View>
        </View>
      </View>
      <ResizeEdges />
    </View>
  )
}

function Chrome(props: { win: WindowRef }) {
  return (
    <View testID="chrome" style={{ height: chromeHeight, flexDirection: 'row', alignItems: 'stretch', flexShrink: 0 }}>
      <View
        testID="chrome-title-region"
        desktop={{ windowDrag: true }}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
      >
        <View
          testID="sidebar-toggle"
          desktop={{ windowDrag: false }}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          activeStyle={{ backgroundColor: color('control-hover') }}
          style={{
            width: toggleSize,
            height: toggleSize,
            marginLeft: toggleLead,
            marginRight: toggleGap,
            borderRadius: points('radius-md'),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="PanelLeft" color={color('muted-foreground')} />
        </View>
      </View>
      <View testID="window-controls" style={{ flexDirection: 'row', flexShrink: 0 }}>
        <WindowButton id="minimize" win={props.win} />
        <WindowButton id="maximize" win={props.win} />
        <WindowButton id="close" win={props.win} />
      </View>
    </View>
  )
}

function WindowButton(props: { id: 'minimize' | 'maximize' | 'close'; win: WindowRef }) {
  const isClose = props.id === 'close'
  const hovered = color('muted-foreground')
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
        width: isClose ? GEOMETRY.windowCloseWidth : GEOMETRY.windowMinWidth,
        height: chromeHeight,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon
        name={props.id === 'minimize' ? 'Minus' : props.id === 'maximize' ? (maximized() ? 'Copy' : 'Square') : 'X'}
        color={hovered}
      />
    </View>
  )
}

function SidebarSpike() {
  return (
    <View style={{ flex: 1, paddingHorizontal: 8, paddingTop: 8, gap: 2 }}>
      <Text style={{ fontSize: 11, fontWeight: '600', letterSpacing: 0.44, color: color('muted-foreground') }}>
        REPOSITORIES
      </Text>
      <View
        testID="sidebar-row"
        style={{
          height: 32,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 8,
          borderRadius: points('radius-lg'),
          backgroundColor: color('sidebar-accent'),
        }}
      >
        <View style={{ width: 16, height: 16, borderRadius: 3, backgroundColor: color('primary') }} />
        <Text style={{ fontSize: 13, color: color('foreground') }}>poietica</Text>
      </View>
    </View>
  )
}

function GallerySpike() {
  const swatches = [
    ['background', color('background')],
    ['chrome', color('chrome')],
    ['foreground', color('foreground')],
    ['muted-foreground', color('muted-foreground')],
    ['divider', color('divider')],
    ['primary', color('primary')],
    ['destructive', color('destructive')],
    ['success', color('success')],
  ] as const

  return (
    <View style={{ flex: 1, padding: 24, gap: 18 }}>
      <Text testID="gallery-title" style={{ fontSize: 19, fontWeight: '600', color: color('foreground') }}>
        令牌画廊 · M0 几何核对 B
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <Each of={swatches} key={(item) => item[0]}>
          {(item) => (
            <View style={{ width: 120, gap: 6 }}>
              <View
                style={{
                  height: 32,
                  borderRadius: points('radius-md'),
                  backgroundColor: item()[1],
                  borderWidth: 1,
                  borderColor: color('divider'),
                }}
              />
              <Text style={{ fontSize: 11, color: color('muted-foreground') }}>{item()[0]}</Text>
            </View>
          )}
        </Each>
      </View>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 10, color: color('muted-foreground') }}>
          micro 10 / caption 11 / xs 12 / sm 14 / base 16
        </Text>
        <Text style={{ fontSize: 12, color: color('foreground') }}>12px 中文排版：本地 AI agent 桌面应用</Text>
        <Text style={{ fontSize: 14, color: color('foreground') }}>14px 中文排版：本地 AI agent 桌面应用</Text>
        <Text style={{ fontSize: 16, color: color('foreground') }}>16px 中文排版：本地 AI agent 桌面应用</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Each of={[6, 8, 10, 12, 16] as const} key={(radius) => String(radius)}>
          {(radius) => (
            <View
              testID={`radius-${radius()}`}
              style={{ width: 48, height: 32, borderRadius: radius(), backgroundColor: color('sidebar-accent') }}
            />
          )}
        </Each>
      </View>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View
          style={{
            width: 120,
            height: 48,
            borderRadius: points('radius-md'),
            backgroundColor: color('background'),
            boxShadow: shadow('sm'),
          }}
        />
        <View
          style={{
            width: 120,
            height: 48,
            borderRadius: points('radius-md'),
            backgroundColor: color('background'),
            boxShadow: shadow('md'),
          }}
        />
        <View
          style={{
            width: 120,
            height: 48,
            borderRadius: points('radius-md'),
            backgroundColor: color('background'),
            boxShadow: shadow('lg'),
          }}
        />
      </View>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <View
          testID="button-primary"
          role="button"
          style={{
            height: 36,
            paddingHorizontal: 16,
            borderRadius: points('radius-md'),
            backgroundColor: color('primary'),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 14, fontWeight: '500', color: color('primary-foreground') }}>主按钮</Text>
        </View>
        <View
          testID="button-outline"
          role="button"
          style={{
            height: 36,
            paddingHorizontal: 16,
            borderRadius: points('radius-md'),
            borderWidth: 1,
            borderColor: color('divider'),
            backgroundColor: color('background'),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 14, fontWeight: '500', color: color('foreground') }}>次按钮</Text>
        </View>
        <View
          testID="input-spike"
          style={{
            width: 240,
            height: 32,
            paddingHorizontal: 10,
            borderRadius: points('radius-md'),
            borderWidth: 1,
            borderColor: color('input-border'),
            backgroundColor: color('input-surface'),
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 12, color: color('placeholder') }}>占位符文本</Text>
        </View>
      </View>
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
