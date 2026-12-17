import { AppMenu, AppMenuItem, color, Icon, type IconName, points } from '@poietica/design-system/nsh'
import { type JSX, signal, Text, View } from 'nsh'

const STRIP_HEIGHT = 40
const CARD_RADIUS = 16
const CARD_CONTROL = 24
const TAB_ACTIVE = '#262626'
const TAB_MIN = 96
const TAB_MAX = 176
const TAB_RADIUS = 6
const LAUNCHER_ROW_MIN = 40
const STRIP_GAP = 4

export interface DockTabItem {
  readonly id: string
  readonly title: string
  readonly icon: IconName
  readonly iconNode?: () => JSX.Element
}

export interface DockOffer {
  readonly id: string
  readonly title: string
  readonly icon: IconName
  readonly description?: string
}

export interface DockProps {
  readonly tabs: () => readonly DockTabItem[]
  readonly activeId: () => string | null
  readonly offers: readonly DockOffer[]
  readonly fullscreen?: boolean
  readonly onSelect: (id: string) => void
  readonly onClose: (id: string) => void
  readonly onOpenOffer: (id: string) => void
  readonly onToggleFullscreen?: () => void
  readonly children: () => JSX.Element
}

export function Dock(props: DockProps) {
  const leftInset = CARD_RADIUS - 4
  const rightInset = CARD_RADIUS + CARD_CONTROL + 4

  return (
    <View testID="auxiliary-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <If
        when={props.tabs().length > 0}
        else={<Launcher offers={props.offers} onOpen={(id) => props.onOpenOffer(id)} />}
      >
        <TabStrip {...props} leftInset={leftInset} rightInset={rightInset} />
      </If>

      <If when={props.tabs().length > 0}>
        <View style={{ flex: 1, minHeight: 0 }}>{props.children()}</View>
      </If>
    </View>
  )
}

function Launcher(props: { readonly offers: readonly DockOffer[]; readonly onOpen: (id: string) => void }) {
  return (
    <View testID="dock-launcher" style={{ flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: '100%', maxWidth: 320, paddingHorizontal: 24, gap: 8 }}>
        <Each of={props.offers} key={(offer) => offer.id}>
          {(offer) => (
            <View
              testID={`dock-offer-${offer().id}`}
              role="button"
              accessibilityLabel={offer().title}
              onPress={() => props.onOpen(offer().id)}
              hoverStyle={{ backgroundColor: launcherHover() }}
              style={{
                minHeight: LAUNCHER_ROW_MIN,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingHorizontal: 12,
                borderRadius: 8,
                backgroundColor: color('launcher'),
              }}
            >
              <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={offer().icon} color={color('foreground')} />
              </View>
              <View style={{ flexShrink: 1, minWidth: 0 }}>
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    fontWeight: '500',
                    numberOfLines: 1,
                    color: color('foreground'),
                  }}
                >
                  {offer().title}
                </Text>
                <If when={(offer().description ?? '') !== ''}>
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      numberOfLines: 1,
                      color: color('muted-foreground'),
                    }}
                  >
                    {offer().description ?? ''}
                  </Text>
                </If>
              </View>
            </View>
          )}
        </Each>
      </View>
    </View>
  )
}

function launcherHover(): string {
  return `color-mix(in srgb, ${color('foreground')} 7%, transparent)`
}

function TabStrip(props: DockProps & { readonly leftInset: number; readonly rightInset: number }) {
  return (
    <View
      testID="dock-tab-strip"
      style={{
        height: STRIP_HEIGHT,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: STRIP_GAP,
        paddingLeft: props.leftInset,
        paddingRight: props.rightInset,
      }}
    >
      <View
        style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: STRIP_GAP, overflow: 'hidden' }}
      >
        <Each of={props.tabs()} key={(tab) => tab.id}>
          {(tab) => (
            <DockTab
              tab={tab()}
              active={props.activeId() === tab().id}
              onSelect={() => props.onSelect(tab().id)}
              onClose={() => props.onClose(tab().id)}
            />
          )}
        </Each>
      </View>

      <NewTabMenu offers={props.offers} onOpen={(id) => props.onOpenOffer(id)} />
      <If when={props.onToggleFullscreen !== undefined}>
        <StripButton
          icon={props.fullscreen === true ? 'Minimize2' : 'Maximize2'}
          label={props.fullscreen === true ? '退出全屏显示' : '全屏显示'}
          active={props.fullscreen === true}
          onPress={() => props.onToggleFullscreen?.()}
        />
      </If>
    </View>
  )
}

function NewTabMenu(props: { readonly offers: readonly DockOffer[]; readonly onOpen: (id: string) => void }) {
  const hovering = signal(false)
  const lit = (): boolean => hovering()
  return (
    <AppMenu
      testID="dock-new-tab"
      align="end"
      trigger={
        <View
          testID="dock-new-tab-trigger"
          role="button"
          accessibilityLabel="新建标签页"
          onMouseEnter={() => hovering.set(true)}
          onMouseLeave={() => hovering.set(false)}
          hoverStyle={{ backgroundColor: color('launcher') }}
          style={{
            width: CARD_CONTROL,
            height: CARD_CONTROL,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: points('radius-md'),
            opacity: lit() ? 1 : 0.6,
          }}
        >
          <Icon name="Plus" color={lit() ? color('foreground') : color('muted-foreground')} />
        </View>
      }
    >
      <Each of={props.offers} key={(offer) => offer.id}>
        {(offer) => (
          <AppMenuItem testID={`dock-new-${offer().id}`} onSelect={() => props.onOpen(offer().id)}>
            <Icon name={offer().icon} color={color('muted-foreground')} size={14} />
            <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>{offer().title}</Text>
          </AppMenuItem>
        )}
      </Each>
    </AppMenu>
  )
}

function DockTab(props: {
  readonly tab: DockTabItem
  readonly active: boolean
  readonly onSelect: () => void
  readonly onClose: () => void
}) {
  const hoveringIcon = signal(false)
  return (
    <View
      testID={`dock-tab-${props.tab.id}`}
      role="button"
      accessibilityLabel={props.tab.title}
      accessibilityState={{ selected: props.active }}
      onPress={() => props.onSelect()}
      hoverStyle={{ backgroundColor: TAB_ACTIVE }}
      style={{
        minWidth: TAB_MIN,
        maxWidth: TAB_MAX,
        flexShrink: 0,
        height: STRIP_HEIGHT - 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        paddingLeft: 6,
        paddingRight: 6,
        borderRadius: TAB_RADIUS,
        backgroundColor: props.active ? TAB_ACTIVE : 'transparent',
      }}
    >
      <View
        testID={`dock-tab-close-${props.tab.id}`}
        role="button"
        accessibilityLabel={`关闭${props.tab.title}`}
        onPress={() => props.onClose()}
        onMouseEnter={() => hoveringIcon.set(true)}
        onMouseLeave={() => hoveringIcon.set(false)}
        style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}
      >
        <If when={hoveringIcon()}>
          <Icon name="X" color={color('foreground')} />
        </If>
        <If when={!hoveringIcon()}>
          {() =>
            props.tab.iconNode === undefined ? (
              <Icon name={props.tab.icon} color={color('foreground')} />
            ) : (
              props.tab.iconNode()
            )
          }
        </If>
      </View>
      <Text
        style={{
          flexShrink: 1,
          fontSize: 12,
          lineHeight: 16,
          numberOfLines: 1,
          color: color('foreground'),
        }}
      >
        {props.tab.title}
      </Text>
    </View>
  )
}

function StripButton(props: {
  readonly icon: IconName
  readonly label: string
  readonly active?: boolean
  readonly onPress: () => void
}) {
  const hovering = signal(false)
  const lit = (): boolean => hovering() || props.active === true
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.active === true }}
      onPress={props.onPress}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: color('launcher') }}
      style={{
        width: CARD_CONTROL,
        height: CARD_CONTROL,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: points('radius-md'),
        opacity: lit() ? 1 : 0.6,
        backgroundColor: props.active === true ? color('launcher') : 'transparent',
      }}
    >
      <Icon name={props.icon} color={lit() ? color('foreground') : color('muted-foreground')} />
    </View>
  )
}
