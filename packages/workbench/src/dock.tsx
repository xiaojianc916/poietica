import { Icon, type IconName } from '@poietica/design-system'
import { type JSX, signal, Text, token, View } from 'nsh'
import { Button, DropdownMenu, DropdownMenuItem, Tabs, TabsClose, TabsList, TabsTrigger, Tooltip } from 'nsh-ui'

const STRIP_HEIGHT = 40
const CARD_RADIUS = 16
const CARD_CONTROL = 24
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
      <Tabs value={props.activeId()} onChange={(event) => props.onSelect(event.value)} class="flex-1 min-w-0">
        <TabsList
          variant="default"
          size="sm"
          accessibilityLabel="辅助面板标签页"
          class="min-w-0 gap-1 overflow-hidden bg-transparent p-0"
        >
          <Each of={props.tabs()} key={(tab) => tab.id}>
            {(tab) => (
              <TabsTrigger
                testID={`dock-tab-${tab().id}`}
                value={tab().id}
                textValue={tab().title}
                accessibilityDescription="Delete 关闭"
                tooltip={tab().hint === undefined ? undefined : <Tooltip>{tab().hint}</Tooltip>}
                onClose={() => props.onClose(tab().id)}
                class="min-w-24 max-w-44 shrink-0 rounded-md px-1.5 py-1 text-xs transition-none corner-squircle"
              >
                {tab().iconNode !== undefined ? (
                  (tab().iconNode?.() ?? null)
                ) : (
                  <Icon name={tab().icon} color={token('foreground')} />
                )}
                {tab().title}
                <TabsClose testID={`dock-tab-close-${tab().id}`} accessibilityLabel={`关闭 ${tab().title}`} />
              </TabsTrigger>
            )}
          </Each>
        </TabsList>
      </Tabs>

      <NewTabMenu offers={props.offers} onOpen={(id) => props.onOpenOffer(id)} />
      <If when={props.onToggleFullscreen !== undefined}>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          testID="dock-fullscreen"
          accessibilityLabel={props.fullscreen === true ? '退出全屏显示' : '全屏显示'}
          expanded={props.fullscreen === true}
          tooltip={<Tooltip>{props.fullscreen === true ? '退出全屏显示' : '全屏显示'}</Tooltip>}
          class="shrink-0 rounded-md p-0 font-normal opacity-60 transition-none hover:bg-launcher hover:opacity-100 aria-expanded:opacity-100 corner-squircle"
          style={{
            width: CARD_CONTROL,
            height: CARD_CONTROL,
            ...(props.fullscreen === true
              ? { backgroundColor: `color-mix(in srgb, ${token('foreground')} 10%, transparent)` }
              : {}),
          }}
          onPress={() => props.onToggleFullscreen?.()}
        >
          <Icon
            name={props.fullscreen === true ? 'Minimize' : 'Maximize'}
            color={props.fullscreen === true ? token('foreground') : token('muted-foreground')}
          />
        </Button>
      </If>
    </View>
  )
}

function NewTabMenu(props: { readonly offers: readonly DockOffer[]; readonly onOpen: (id: string) => void }) {
  const hovering = signal(false)
  const lit = (): boolean => hovering()
  return (
    <DropdownMenu
      testID="dock-new-tab"
      align="end"
      contentStyle={{ minWidth: 160 }}
      trigger={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          testID="dock-new-tab-trigger"
          accessibilityLabel="新建标签页"
          tooltip={<Tooltip>新建标签页</Tooltip>}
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
        </Button>
      }
    >
      <Each of={props.offers} key={(offer) => offer.id}>
        {(offer) => (
          <DropdownMenuItem testID={`dock-new-${offer().id}`} onSelect={() => props.onOpen(offer().id)}>
            <Icon name={offer().icon} color={token('muted-foreground')} />
            {offer().title}
          </DropdownMenuItem>
        )}
      </Each>
    </DropdownMenu>
  )
}
