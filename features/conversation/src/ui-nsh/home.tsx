import { Button } from '@poietica/design-system/nsh'
import {
  Composer,
  type ComposerAttachment,
  type ComposerCommand,
  type ComposerPastedFile,
  type PaletteMcpServer,
  type PaletteSkill,
  type SessionConfigControl,
} from '@poietica/feature-composer/ui-nsh'
import { Animated, colorScheme, createAnimatedValue, Easing, effect, Image, Text, token, View } from 'nsh'
import { MASCOT_DARK, MASCOT_LIGHT } from './assets/mascot.generated'

const GRID = 768
const GUTTER = 24

export interface HomeProps {
  readonly providerConfigured: readonly boolean[]
  readonly providersReady: boolean
  readonly workspaceName: string | null
  readonly workspaces: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId: string | null
  readonly controls: () => readonly SessionConfigControl[]
  readonly controlsPending: () => boolean
  readonly branch: () => string | null
  readonly branches: () => readonly string[]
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
    <View testID="home" style={{ flex: 1, minHeight: 0, backgroundColor: token('cp-ground') }}>
      <View style={{ height: 40, flexShrink: 0, backgroundColor: token('cp-ground') }} />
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
                <Text testID="setup-hint" style={{ fontSize: 13, lineHeight: 19.5, color: token('muted-foreground') }}>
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
