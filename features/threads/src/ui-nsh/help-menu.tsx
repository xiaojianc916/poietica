import {
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  BrandMark,
  color,
  Icon,
  points,
  Spinner,
} from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'

/*
 * 侧栏底部的帮助菜单（照 workbench/parts/sidebar-footer.tsx 的 HelpMenu 逐条）。
 *
 * 四行、两组、一条分隔线：项目文档 / 检查更新 / GitHub ─ 开发者工具。
 * 卡面 160 宽（原版 min-w-40）、内边距 4、行 28 高起（min-h-7）、圆角 4（原版 rounded-sm）、
 * 分隔线 0.5 通栏到卡边（原版 -mx-1 抹掉卡面那 4px 内边距）。
 * 触发器 28 见方、圆角 md、静息 ink-muted、悬停铺 sidebar-accent 并提亮到 foreground。
 *
 * 更新那一行只负责**发起**：结果由横幅报（菜单一关就卸载，结果留在这里等于没报）。
 * 点完菜单不收起（原版 closeOnClick={false}），那一枚转着的字形就在原地说「正在检查」。
 */

/** 「检查更新」七档（照 update contract 的 phase，外加 idle / disabled）。 */
export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'disabled' | 'error'

export interface HelpMenuProps {
  /** 项目文档地址（config/default.json 的 docsUrl）。 */
  readonly docsUrl: string
  /** 仓库地址（config/default.json 的 repositoryUrl）。 */
  readonly repositoryUrl: string
  readonly updatePhase: () => UpdatePhase
  readonly onCheckUpdate: () => void
  readonly onOpenDevtools: () => void
  readonly onOpenUrl: (url: string) => void
}

const HEADER_BUTTON = 28
/* 菜单行：14 号字、行高 1.625 = 22.75（原版 text-sm leading-relaxed）。 */
const ROW_FONT = 14
const ROW_LINE = 22.75

/** 那一行的读屏提示（原版 update-row.tsx 的 hintOf）。 */
function hintOf(phase: UpdatePhase): string {
  switch (phase) {
    case 'checking':
      return '正在检查更新'
    case 'downloading':
      return '正在下载更新'
    case 'ready':
      return '新版本已就绪，点击安装'
    default:
      return '检查更新'
  }
}

export function HelpMenu(props: HelpMenuProps) {
  const open = signal(false)
  const busy = (): boolean => props.updatePhase() === 'checking' || props.updatePhase() === 'downloading'
  const disabled = (): boolean => busy() || props.updatePhase() === 'disabled'

  return (
    <AppMenu
      testID="help-menu"
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="top"
      align="end"
      offset={4}
      /* 卡宽 160（原版 min-w-40 = 10rem）：minWidth 也要给，通用那一副脸的 168 会顶住 width。
       * border-box：原版那 160 含 1px 边线，content-box 会多出两像素。 */
      popupStyle={{ width: 160, minWidth: 160, maxWidth: 160, boxSizing: 'border-box' }}
      trigger={
        <View
          testID="help-menu-trigger"
          role="button"
          accessibilityLabel="帮助"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{
            width: HEADER_BUTTON,
            height: HEADER_BUTTON,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: points('radius-md'),
            backgroundColor: open() ? color('sidebar-accent') : 'transparent',
          }}
        >
          <Icon name="CircleQuestionMark" color={open() ? color('foreground') : color('cp-ink-muted')} />
        </View>
      }
    >
      <AppMenuItem
        testID="help-docs"
        onSelect={() => {
          props.onOpenUrl(props.docsUrl)
        }}
      >
        <Icon name="BookOpen" color={color('muted-foreground')} />
        <Text style={{ flexShrink: 1, fontSize: ROW_FONT, lineHeight: ROW_LINE, color: color('foreground') }}>
          项目文档
        </Text>
      </AppMenuItem>

      <AppMenuItem
        testID="help-check-update"
        disabled={disabled()}
        closeOnSelect={false}
        onSelect={() => {
          props.onCheckUpdate()
        }}
      >
        <Icon name="Download" color={color('muted-foreground')} />
        <Text
          accessibilityLabel={hintOf(props.updatePhase())}
          style={{ flexShrink: 1, fontSize: ROW_FONT, lineHeight: ROW_LINE, color: color('foreground') }}
        >
          检查更新
        </Text>
        <View style={{ flex: 1 }} />
        <If when={props.updatePhase() === 'checking'}>
          <Spinner size={16} color={color('muted-foreground')} />
        </If>
      </AppMenuItem>

      <AppMenuItem
        testID="help-github"
        onSelect={() => {
          props.onOpenUrl(props.repositoryUrl)
        }}
      >
        <BrandMark name="github" color={color('muted-foreground')} />
        <Text style={{ flexShrink: 1, fontSize: ROW_FONT, lineHeight: ROW_LINE, color: color('foreground') }}>
          GitHub
        </Text>
      </AppMenuItem>

      {/* 原版 -mx-1：分隔线抹掉卡面那 4px 内边距，横贯整卡。 */}
      <AppMenuSeparator style={{ marginHorizontal: -4 }} />

      <AppMenuItem
        testID="help-devtools"
        spacing={false}
        onSelect={() => {
          props.onOpenDevtools()
        }}
      >
        <Icon name="Code" color={color('muted-foreground')} />
        <Text style={{ flexShrink: 1, fontSize: ROW_FONT, lineHeight: ROW_LINE, color: color('foreground') }}>
          开发者工具
        </Text>
      </AppMenuItem>
    </AppMenu>
  )
}
