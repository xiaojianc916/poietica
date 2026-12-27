import {
  AppMenu,
  AppMenuItem,
  Button,
  Icon,
  IconButton,
  type IconName,
  Pressable,
  Tab,
  Tabs,
  Tooltip,
} from '@poietica/design-system'
import { type JSX, reduceMotion, signal, Text, token, View } from 'nsh'

const STRIP_HEIGHT = 40
const CARD_RADIUS = 16
const CARD_CONTROL = 24
const TAB_HEIGHT = 24
const TAB_ICON = 16
const TAB_PAD_X = 6
const STRIP_GAP = 4

export interface DockTabItem {
  readonly id: string
  readonly title: string
  readonly icon: IconName
  readonly iconNode?: () => JSX.Element
  readonly hint?: string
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
      <View style={{ width: '100%', maxWidth: 320, marginTop: 24, paddingHorizontal: 24, gap: 8 }}>
        <Each of={props.offers} key={(offer) => offer.id}>
          {(offer) => (
            <Button
              testID={`dock-offer-${offer().id}`}
              variant="ghost"
              accessibilityLabel={offer().title}
              class="h-10 justify-start gap-3 rounded-lg px-3 py-0 text-left transition-none corner-squircle"
              style={{ backgroundColor: token('launcher') }}
              hoverStyle={{ backgroundColor: token('launcher-hover') }}
              onPress={() => props.onOpen(offer().id)}
            >
              <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={offer().icon} color={token('foreground')} />
              </View>
              <View style={{ flexShrink: 1, minWidth: 0 }}>
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    fontWeight: '500',
                    numberOfLines: 1,
                    color: token('foreground'),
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
                      color: token('muted-foreground'),
                    }}
                  >
                    {offer().description ?? ''}
                  </Text>
                </If>
              </View>
            </Button>
          )}
        </Each>
      </View>
    </View>
  )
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
      <Tabs accessibilityLabel="辅助面板标签页" class="flex-1 min-w-0 flex-row items-center gap-1 overflow-hidden">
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
      </Tabs>

      <NewTabMenu offers={props.offers} onOpen={(id) => props.onOpenOffer(id)} />
      <If when={props.onToggleFullscreen !== undefined}>
        <IconButton
          testID="dock-fullscreen"
          label={props.fullscreen === true ? '退出全屏显示' : '全屏显示'}
          variant="ghost"
          size="icon"
          expanded={props.fullscreen === true}
          tooltip={<Tooltip text={props.fullscreen === true ? '退出全屏显示' : '全屏显示'} />}
          class="size-6 shrink-0 rounded-md p-0 opacity-60 transition-none hover:bg-launcher hover:opacity-100 aria-expanded:opacity-100 corner-squircle"
          style={
            props.fullscreen === true
              ? { backgroundColor: `color-mix(in srgb, ${token('foreground')} 10%, transparent)` }
              : undefined
          }
          onPress={() => props.onToggleFullscreen?.()}
        >
          <Icon
            name={props.fullscreen === true ? 'Minimize2' : 'Maximize2'}
            color={props.fullscreen === true ? token('foreground') : token('muted-foreground')}
          />
        </IconButton>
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
      popupStyle={{ minWidth: 160 }}
      trigger={
        <Pressable
          testID="dock-new-tab-trigger"
          accessibilityLabel="新建标签页"
          tooltip={<Tooltip text="新建标签页" />}
          onMouseEnter={() => hovering.set(true)}
          onMouseLeave={() => hovering.set(false)}
          hoverStyle={{ backgroundColor: token('launcher') }}
          style={{
            width: CARD_CONTROL,
            height: CARD_CONTROL,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            opacity: lit() ? 1 : 0.6,
          }}
        >
          <Icon name="Plus" color={lit() ? token('foreground') : token('muted-foreground')} />
        </Pressable>
      }
    >
      <Each of={props.offers} key={(offer) => offer.id}>
        {(offer) => (
          <AppMenuItem testID={`dock-new-${offer().id}`} onSelect={() => props.onOpen(offer().id)}>
            <Icon name={offer().icon} color={token('muted-foreground')} />
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>{offer().title}</Text>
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
  const fade = (): number => (reduceMotion() ? 0 : 150)
  return (
    <View
      onKeyDown={(event) => {
        if (event.key === 'Delete') props.onClose()
      }}
      style={{ flexShrink: 0, flexDirection: 'row' }}
    >
      <Tab
        testID={`dock-tab-${props.tab.id}`}
        selected={props.active}
        accessibilityLabel={props.tab.title}
        accessibilityDescription="Delete 关闭"
        tooltip={props.tab.hint === undefined ? undefined : <Tooltip text={props.tab.hint} />}
        onPress={props.onSelect}
        class="group min-w-24 max-w-44 shrink-0 flex-row items-center gap-0.5 rounded-md px-1.5 py-1 text-xs transition-none selected:bg-dock-tab-active hover:bg-dock-tab-active corner-squircle"
      >
        <View
          style={{
            width: TAB_ICON,
            height: TAB_ICON,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: hoveringIcon() ? 0 : 1,
            transitionProperty: 'opacity',
            transitionDuration: fade(),
            transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
            pointerEvents: 'none',
          }}
        >
          <If when={props.tab.iconNode !== undefined} else={<Icon name={props.tab.icon} color={token('foreground')} />}>
            {props.tab.iconNode?.() ?? null}
          </If>
        </View>
        <Text
          style={{
            flexShrink: 1,
            minWidth: 0,
            fontSize: 12,
            lineHeight: 16,
            numberOfLines: 1,
            color: token('foreground'),
          }}
        >
          {props.tab.title}
        </Text>
        <View
          testID={`dock-tab-close-${props.tab.id}`}
          accessible={false}
          focusable={false}
          onPress={() => props.onClose()}
          onMouseEnter={() => hoveringIcon.set(true)}
          onMouseLeave={() => hoveringIcon.set(false)}
          style={{
            position: 'absolute',
            left: TAB_PAD_X,
            top: (TAB_HEIGHT - TAB_ICON) / 2,
            width: TAB_ICON,
            height: TAB_ICON,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View
            style={{
              width: TAB_ICON,
              height: TAB_ICON,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: hoveringIcon() ? 1 : 0,
              transitionProperty: 'opacity',
              transitionDuration: fade(),
              transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
              pointerEvents: 'none',
            }}
          >
            <Icon name="X" color={token('foreground')} />
          </View>
        </View>
      </Tab>
    </View>
  )
}
