import { AppMenu, AppMenuItem, color, Icon, type IconName, points } from '@poietica/design-system/nsh'
import { type JSX, signal, Text, View } from 'nsh'

/*
 * 右坞：启动器 / 标签条 + 内容。
 *
 * 照 packages/workbench/src/parts/auxiliary-dock.tsx 与 auxiliary.css：
 * - 一格都没开时**只画启动器**（占满整格、垂直居中）：一列 max 320、左右 24、行间 8；
 *   每行最小高 40、圆角 8、左对齐、图标 16 + 标题 14/500；底读 --ui-launcher。
 *   早先启动器与内容同时渲染，于是上半是启动器、下半留着上一格的内容 —— 两处都不对。
 * - 有格时画标签条 + 那一格：条高 40；左让位 = 圆角 16 − 4 = 12（标签左缘顺着面板左上弧走），
 *   右让位 = 圆角 + 控件 24 + 4 = 44（全屏时收回成圆角 16）。
 * - 标签：min-w 96 / max-w 176、内边距 4/6、圆角 6、间距 2、12px；活动底 #262626（两套主题同值）。
 * - 标签图标 16：指针压在图标那 16pt 上时字形让位给叉（整行悬停不触发）。
 * - 条右端两枚 24 见方：加号（开新格菜单）与全屏开关。收起整个坞的那一枚在主区右上角（conversation-control），不在这里。
 *
 * nsh 的硬规则：组件体只跑一次，体里读到的值从此是快照。所以这里**一切会变的值都写成取值函数**
 * （`tabs={() => …}`、`empty()`、`active()`），在 JSX 里求值才是 binding。早先 `const empty = props.tabs.length === 0`
 * 冻结在挂载时的空数组上 —— 坞因此永远停在启动器，点启动器里的行也不会离开它。
 */

const STRIP_HEIGHT = 40
const CARD_RADIUS = 16
const CARD_CONTROL = 24
/* 与 auxiliary.css 的 .auxiliary-dock-tab 同值：活动底是产品指定的恒定深块，不跟主题走。 */
const TAB_ACTIVE = '#262626'
const TAB_MIN = 96
const TAB_MAX = 176
const TAB_RADIUS = 6
const LAUNCHER_ROW_MIN = 40
/* 加号与全屏之间、以及它们与标签之间的间距（DOM 的 gap-1）。 */
const STRIP_GAP = 4

export interface DockTabItem {
  readonly id: string
  readonly title: string
  readonly icon: IconName
  /** 自定义标签记号（子代理标签画瓦片脸）；给了它就不画 icon。 */
  readonly iconNode?: () => JSX.Element
}

export interface DockOffer {
  readonly id: string
  readonly title: string
  readonly icon: IconName
  /** 启动器第二行说明（DOM 的 offer.description）。没有就只画标题一行。 */
  readonly description?: string
}

export interface DockProps {
  /** 已开的格（取值函数：坞开着时随 Core 与用户操作变）。 */
  readonly tabs: () => readonly DockTabItem[]
  readonly activeId: () => string | null
  readonly offers: readonly DockOffer[]
  readonly fullscreen?: boolean
  readonly onSelect: (id: string) => void
  readonly onClose: (id: string) => void
  readonly onOpenOffer: (id: string) => void
  readonly onToggleFullscreen?: () => void
  /** 内容：按当前活动的格画（取值函数，切格时重算）。 */
  readonly children: () => JSX.Element
}

export function Dock(props: DockProps) {
  const leftInset = CARD_RADIUS - 4
  /*
   * 右让位 = 圆角 16 + 外壳那枚面板开关 24 + 间距 4 = 44（DOM 的
   * `pr-[calc(radius+control+0.25rem)]`）。外壳开关钉在卡片右上角、距窗口右缘
   * gap+radius=24，换算到卡片右缘是 16..40，标签条的按钮必须停在这条线以内。
   * 早先按「两枚控件 + 额外占位」算成 96，中间就空出一大截。
   */
  const rightInset = CARD_RADIUS + CARD_CONTROL + 4

  return (
    <View testID="auxiliary-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      {/*
       * 启动器与内容是**二选一**：没有格时整格只有启动器（垂直居中），
       * 有格时才是「标签条 + 那一格」。两者同画会留下半屏空白和上一格的残影。
       * `props.tabs()` 在这里（JSX 里）读，才是 binding；体里读一次会冻结。
       */}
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

/* 启动器：居中一列（max 320、左右 24、行间 8），行最小高 40、圆角 8、图标 16 + 标题 14/500。 */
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

/*
 * 启动器行悬停：浅色是 currentColor 7% 的墨；深色压在 #1f1f1f 上抬一档（#2a2a2a）。
 * 在 JSX 里求值（hoverStyle 的属性值），才是 binding —— 体里求值会冻结在挂载时的主题上。
 */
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

      {/*
       * 条右端两枚：加号（开新格菜单）与全屏开关，各 24 见方、间距 4。
       * 让位已在 paddingRight 里给足（圆角 + 外壳那枚开关 + 间距），这里不再补占位块 ——
       * 补了会让两枚按钮离右缘更远，中间空出一截。
       */}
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

/*
 * 加号：下拉出全部可开的格（DOM 的 AuxiliaryNewTabMenu，ToolbarMenu 24 见方、静息六成）。
 * 这里按同一条度量自绘触发器（nsh 侧没有 DOM 那套 ToolbarMenu），菜单本体走设计系统的 AppMenu。
 */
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

/* 标签：静息只显示图标与标题，指针压在图标那 16pt 上时换成叉。 */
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

/*
 * 条右端那几枚：24 见方、圆角 md。静息六成不透明、字色 muted；
 * 悬停铺 launcher 底、回到全不透明、字色提到 foreground（DOM 的 opacity-60 → 100 + hover:text-foreground）。
 */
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
