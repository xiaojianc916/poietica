import { signal, Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import {
  Composer,
  type ComposerAttachment,
  type ComposerCommand,
  type ComposerPastedFile,
  type PaletteMcpServer,
  type PaletteSkill,
  type SessionConfigControl,
} from './composer'
import type { ComposerWorktreeProps } from './composer/worktree-toggle'
import { ImageLightbox } from './image-lightbox'
import type { LightboxRequest, OpenLightbox } from './lightbox-model'
import { Mascot, type MascotPointer } from './mascot/mascot'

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
  readonly worktree?: ComposerWorktreeProps
  readonly attachments?: () => readonly ComposerAttachment[]
  readonly onAddAttachments?: () => void
  readonly onRemoveAttachment?: (attachmentId: string) => void
  readonly onPasteAttachments?: (files: readonly ComposerPastedFile[], tooLarge: readonly string[]) => void
  readonly onDropFiles?: (uris: readonly string[]) => void
  readonly autoTour: () => boolean
  readonly followPointer: () => boolean
  readonly pointer?: () => MascotPointer | null
}

export function Home(props: HomeProps) {
  const needsSetup = () => props.providersReady && props.providerConfigured.every((configured) => !configured)
  const lightbox = signal<LightboxRequest | null>(null)
  const openImages: OpenLightbox = (images, index) => {
    if (images.length === 0) return
    lightbox.set({ images, index: Math.max(0, Math.min(index, images.length - 1)) })
  }

  return (
    <View testID="home" style={{ flex: 1, minHeight: 0, backgroundColor: token('background') }}>
      <View style={{ height: 40, flexShrink: 0, backgroundColor: token('background') }} />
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
          <Mascot autoTour={props.autoTour} followPointer={props.followPointer} pointer={props.pointer} />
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
              onOpenImage={openImages}
              onPasteAttachments={props.onPasteAttachments}
              onDropFiles={props.onDropFiles}
              worktree={props.worktree}
            />
          </View>
        </View>

        <View style={{ flex: 1, minHeight: 0 }} />
      </View>
      <ImageLightbox
        request={() => lightbox()}
        onIndexChange={(index) => {
          lightbox.update((current) => (current === null ? null : { ...current, index }))
        }}
        onClose={() => lightbox.set(null)}
      />
    </View>
  )
}
