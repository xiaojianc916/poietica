import { Button, color } from '@poietica/design-system/nsh'
import {
  Composer,
  type ComposerAttachment,
  type ComposerCommand,
  type ComposerPastedFile,
  type PaletteMcpServer,
  type PaletteSkill,
  type SessionConfigControl,
} from '@poietica/feature-composer/ui-nsh'
import { Animated, colorScheme, createAnimatedValue, Easing, effect, Image, Text, View } from 'nsh'
import { MASCOT_DARK, MASCOT_LIGHT } from './assets/mascot.generated'

/*
 * 入口页：顶部服务商提示、居中吉祥物、输入卡。
 * 纵向结构照 assistant-surface：header 40 / entry(flex1, justify-end) / dock / ballast(flex1)，
 * 输入卡因此在主区里垂直居中。
 */

const GRID = 768
const GUTTER = 24

export interface HomeProps {
  readonly providerConfigured: readonly boolean[]
  /** 服务商列表已经真的读回来；加载中不当成「一个都没配」。 */
  readonly providersReady: boolean
  readonly workspaceName: string | null
  readonly workspaces: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId: string | null
  /**
   * 入口页的控件表（还没有对话，读的是草稿表）。**传取值函数**：组件只跑一次，
   * 值当 props 传进来就冻在首帧（Core 还没就绪时是空表），工具栏会永远空着。
   */
  readonly controls: () => readonly SessionConfigControl[]
  readonly controlsPending: () => boolean
  /** 当前工作区分支（没有就不画那枚 chip）。 */
  readonly branch: () => string | null
  /** 本地分支表（分支弹层的名单）。 */
  readonly branches: () => readonly string[]
  /** 加号面板的技能与 MCP 名册。 */
  readonly skills: () => readonly PaletteSkill[]
  readonly mcpServers: () => readonly PaletteMcpServer[]
  readonly onSelectControl: (controlId: string, value: string) => void
  readonly slashCommands?: () => readonly ComposerCommand[]
  readonly controlsOpenRequest?: () => { readonly seq: number; readonly pane: 'level' | 'model' } | null
  readonly onSelectWorkspace: (workspaceId: string) => void
  readonly onAddWorkspace: () => void
  readonly onSelectBranch: (branch: string) => void
  readonly onCreateBranch: (branch: string) => void
  readonly onOpenSettings: () => void
  readonly onSend: (text: string, skills?: readonly string[]) => void
  readonly draft?: string
  readonly draftRevision?: () => number
  readonly onDraftChange?: (text: string) => void
  readonly focusRequest?: () => number
  readonly attachments?: () => readonly ComposerAttachment[]
  readonly onAddAttachments?: () => void
  readonly onRemoveAttachment?: (attachmentId: string) => void
  readonly onPasteAttachments?: (files: readonly ComposerPastedFile[], tooLarge: readonly string[]) => void
  readonly onDropFiles?: (uris: readonly string[]) => void
}

export function Home(props: HomeProps) {
  const needsSetup = () => props.providersReady && props.providerConfigured.every((configured) => !configured)

  return (
    <View testID="home" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
      <View style={{ height: 40, flexShrink: 0, backgroundColor: color('cp-ground') }} />
      <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
        <View
          style={{
            flex: 1,
            minHeight: 0,
            paddingTop: GUTTER,
            paddingBottom: 39,
            paddingHorizontal: GUTTER,
            alignItems: 'center',
          }}
        >
          <View testID="entry-notices" style={{ width: '100%', maxWidth: GRID, marginBottom: 'auto' }}>
            {needsSetup() ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                <Text testID="setup-hint" style={{ fontSize: 13, lineHeight: 19.5, color: color('muted-foreground') }}>
                  还没有配置任何模型服务商
                </Text>
                <Button variant="secondary" size="xs" testID="setup-button" onPress={() => props.onOpenSettings()}>
                  去设置
                </Button>
              </View>
            ) : null}
          </View>
          <Mascot />
        </View>

        <View style={{ flexShrink: 0, paddingTop: 8, paddingBottom: GUTTER, paddingHorizontal: GUTTER }}>
          <View style={{ width: '100%', maxWidth: GRID, alignSelf: 'center' }}>
            <Composer
              workspaceName={props.workspaceName}
              workspaces={props.workspaces}
              activeWorkspaceId={props.activeWorkspaceId}
              branch={props.branch}
              branches={props.branches}
              skills={props.skills}
              mcpServers={props.mcpServers}
              controls={props.controls}
              controlsPending={props.controlsPending}
              slashCommands={props.slashCommands}
              controlsOpenRequest={props.controlsOpenRequest}
              onSelectControl={props.onSelectControl}
              onSelectWorkspace={props.onSelectWorkspace}
              onAddWorkspace={props.onAddWorkspace}
              onSelectBranch={props.onSelectBranch}
              onCreateBranch={props.onCreateBranch}
              onSubmit={props.onSend}
              draft={props.draft ?? ''}
              draftRevision={props.draftRevision}
              onDraftChange={props.onDraftChange}
              focusRequest={props.focusRequest}
              attachments={props.attachments}
              onAddAttachments={props.onAddAttachments}
              onRemoveAttachment={props.onRemoveAttachment}
              onPasteAttachments={props.onPasteAttachments}
              onDropFiles={props.onDropFiles}
            />
          </View>
        </View>

        <View style={{ flex: 1, minHeight: 0 }} />
      </View>
    </View>
  )
}

function Mascot() {
  /* 静态帧取自 Electron 运行时（含渐变与睁眼），上下浮动在 nsh 侧重做：幅度 4pt、4.8s 一往返。 */
  const bob = createAnimatedValue(0)
  effect(() => {
    const float = Animated.loop(
      Animated.sequence([
        Animated.timing(bob, { toValue: -4, duration: 2400, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(bob, { toValue: 0, duration: 2400, easing: Easing.inOut(Easing.ease) }),
      ]),
    )
    float.start()
    return () => float.stop()
  })
  return (
    <View testID="mascot" style={{ width: 144, height: 144, transform: [{ translateY: bob }] }}>
      <Image src={colorScheme() === 'dark' ? MASCOT_DARK : MASCOT_LIGHT} style={{ width: 144, height: 144 }} />
    </View>
  )
}
