import { color, Icon, points, raw } from '@poietica/design-system/nsh'
import { effect, Image, type JSX, Overlay, signal, Text, View } from 'nsh'
import {
  createRichEditor,
  defineExtension,
  focus as focusCommand,
  RichEditor,
  RichEditorPlugin,
  type RichEditorRef,
} from 'nsh/base'
import {
  ComposerPalette,
  mcpGroup,
  modeGroup,
  type PaletteGroup,
  type PaletteMcpServer,
  type PaletteRow,
  type PaletteSkill,
  skillsGroup,
} from './composer-palette'
import { ContextGauge } from './context-gauge'
import type { SessionConfigControl, SessionUsageView } from './controls'
import { ModelPicker } from './model-picker'
import { PermissionPicker } from './permission-picker'
import { BranchPicker, WorkspacePicker } from './pickers'
import { type ComposerDraftRead, composerExtensions, insertPromptChip, readComposerDraft } from './prompt-chip'
import { type ComposerCommand, slashStateOf } from './slash-model'
import { slashPaletteGroups } from './slash-palette'

export interface ComposerAttachment {
  readonly id: string
  readonly name: string
  readonly kind: 'image' | 'file'
  readonly size?: number
  readonly previewData?: string
}

export interface ComposerPastedFile {
  readonly name: string
  readonly mime: string
  readonly data: Uint8Array
}

export interface ComposerProps {
  readonly workspaceName: string | null
  readonly placeholder?: string
  readonly running?: boolean
  readonly disabled?: boolean
  readonly showContext?: boolean
  readonly threadId?: string | null
  readonly draft?: string
  readonly draftRevision?: () => number
  readonly controls?: () => readonly SessionConfigControl[]
  readonly controlsPending?: () => boolean
  readonly onSelectControl?: (controlId: string, value: string) => void
  readonly slashCommands?: () => readonly ComposerCommand[]
  readonly contextOpenRequest?: () => number
  readonly controlsOpenRequest?: () => { readonly seq: number; readonly pane: 'level' | 'model' } | null
  readonly usage?: () => SessionUsageView | undefined
  readonly workspaces?: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId?: string | null
  readonly branch?: () => string | null
  readonly branches?: () => readonly string[]
  readonly skills?: () => readonly PaletteSkill[]
  readonly mcpServers?: () => readonly PaletteMcpServer[]
  readonly onSelectWorkspace?: (workspaceId: string) => void
  readonly onAddWorkspace?: () => void
  readonly onSelectBranch?: (branch: string) => void
  readonly onCreateBranch?: (branch: string) => void
  readonly onSubmit?: (text: string, skills?: readonly string[]) => void
  readonly onStop?: () => void
  readonly onDraftChange?: (text: string) => void
  readonly attachments?: () => readonly ComposerAttachment[]
  readonly onAddAttachments?: () => void
  readonly onRemoveAttachment?: (attachmentId: string) => void
  readonly onPasteAttachments?: (files: readonly ComposerPastedFile[], tooLarge: readonly string[]) => void
  readonly onDropFiles?: (uris: readonly string[]) => void
  readonly focusRequest?: () => number
  readonly leading?: JSX.Element
  readonly addHidden?: boolean
  readonly gaugeHidden?: boolean
  readonly submitHidden?: boolean
}

const NO_CONTROLS: readonly SessionConfigControl[] = []

export function Composer(props: ComposerProps) {
  const hasText = signal(false)
  const paletteOpen = signal(false)
  const draftText = signal(props.draft ?? '')
  const slashHighlighted = signal(0)
  const slashMuted = signal(false)
  const dragOver = signal(false)
  const previewImage = signal<string | null>(null)
  const editorRef = signal<RichEditorRef | null>(null)
  const controls = (): readonly SessionConfigControl[] => props.controls?.() ?? NO_CONTROLS
  const pending = (): boolean => props.controlsPending?.() === true
  const attachments = (): readonly ComposerAttachment[] => props.attachments?.() ?? []
  let navPlugin: RichEditorPlugin
  let lastSlashKey: string | null = null

  const syncDraft = (): ComposerDraftRead => {
    const draft = readComposerDraft(editor)
    hasText.set(draft.text.trim().length > 0)
    draftText.set(draft.text)
    refreshSlashState()
    props.onDraftChange?.(draft.text)
    return draft
  }

  const submit = () => {
    const disabled = props.disabled === true || props.workspaceName === null
    if (disabled || props.running === true) return
    const draft = readComposerDraft(editor)
    const text = draft.text.trim()
    if (text === '' && attachments().length === 0) return
    editor.setContent('', 'text')
    hasText.set(false)
    draftText.set('')
    refreshSlashState()
    props.onDraftChange?.('')
    props.onSubmit?.(text, draft.skills)
  }

  const plugin = new RichEditorPlugin('composer-keys').captureKeys(['Enter'], () => handleEnter())
  plugin.capturing = true
  navPlugin = new RichEditorPlugin('composer-nav').captureKeys(['ArrowUp', 'ArrowDown', 'Tab', 'Escape'], (key) =>
    handleNavKey(key),
  )
  const editor = createRichEditor({
    content: props.draft ?? '',
    extensions: [
      defineExtension({
        name: 'composerKeys',
        priority: 1000,
        addProseMirrorPlugins: () => [plugin],
      }),
      defineExtension({
        name: 'composerNav',
        priority: 999,
        addProseMirrorPlugins: () => [navPlugin],
      }),
      ...composerExtensions(),
    ],
  })
  plugin.capturing = true
  editor.on('update', () => {
    syncDraft()
  })
  refreshSlashState()

  let handledSlashCommands: readonly ComposerCommand[] | null = null
  effect(() => {
    const commands = props.slashCommands?.() ?? []
    if (commands === handledSlashCommands) return
    handledSlashCommands = commands
    refreshSlashState()
  })

  let handledDraftRevision = props.draftRevision?.() ?? 0
  effect(() => {
    const revision = props.draftRevision?.() ?? 0
    if (revision === handledDraftRevision) return
    handledDraftRevision = revision
    editor.setContent(props.draft ?? '', 'text')
    syncDraft()
  })

  let handledFocus = 0
  effect(() => {
    const request = props.focusRequest?.() ?? 0
    const ref = editorRef()
    if (request === handledFocus || ref === null) return
    handledFocus = request
    ref.focus()
  })

  let mountedThread: string | null | undefined
  effect(() => {
    const thread = props.threadId ?? null
    if (mountedThread === thread) return
    const first = mountedThread === undefined
    mountedThread = thread
    if (first) return
    editor.setContent(props.draft ?? '', 'text')
    syncDraft()
  })

  const active = () =>
    (hasText() || attachments().length > 0) && props.workspaceName !== null && props.disabled !== true
  const press = () => {
    if (props.running === true) props.onStop?.()
    else submit()
  }

  function slashQuery(): string | null {
    const commands = props.slashCommands?.() ?? []
    if (commands.length === 0) return null
    const text = draftText()
    return slashStateOf(text) === null ? null : text
  }

  function slashGroups(): readonly PaletteGroup[] {
    const query = slashQuery()
    if (query === null) return []
    return slashPaletteGroups(props.slashCommands?.() ?? [], query)
  }

  function slashOpen(): boolean {
    return !slashMuted() && slashGroups().length > 0
  }

  function groups(): readonly PaletteGroup[] {
    const list: PaletteGroup[] = [
      {
        id: 'compose',
        heading: '添加',
        rows: [{ id: 'compose:file', icon: 'Paperclip', label: '添加文件', hint: 'Ctrl+U' }],
      },
    ]
    const modes = modeGroup(controls())
    if (modes !== undefined) list.push(modes)
    const skills = skillsGroup(props.skills?.() ?? [])
    if (skills !== undefined) list.push(skills)
    const mcp = mcpGroup(props.mcpServers?.() ?? [])
    if (mcp !== undefined) list.push(mcp)
    return list
  }

  function shownGroups(): readonly PaletteGroup[] {
    return slashOpen() ? slashGroups() : groups()
  }

  function paletteVisible(): boolean {
    return slashOpen() || (paletteOpen() && groups().length > 0)
  }

  function shownRows(): readonly PaletteRow[] {
    return shownGroups().flatMap((group) => group.rows)
  }

  function activeRow(): PaletteRow | undefined {
    const rows = shownRows()
    return rows[slashHighlighted()] ?? rows[0]
  }

  function syncCapture(): void {
    navPlugin.capturing = paletteVisible()
  }

  function refreshSlashState(): void {
    const query = slashQuery()
    if (query !== lastSlashKey) {
      const entering = query !== null && lastSlashKey === null
      lastSlashKey = query
      slashHighlighted.set(0)
      if (entering) {
        slashMuted.set(false)
        paletteOpen.set(false)
      }
    }
    syncCapture()
  }

  function handleEnter(): void {
    if (paletteVisible()) {
      const row = activeRow()
      if (row !== undefined) {
        pickRow(row, 'enter')
        return
      }
    }
    submit()
  }

  function handleNavKey(key: string): void {
    if (key === 'Escape') {
      if (slashOpen()) slashMuted.set(true)
      else paletteOpen.set(false)
      syncCapture()
      editor.focus()
      return
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const count = shownRows().length
      if (count === 0) return
      slashHighlighted.update((at) => (at + (key === 'ArrowDown' ? 1 : -1) + count) % count)
      return
    }
    if (key === 'Tab') {
      const row = activeRow()
      if (row !== undefined) pickRow(row, 'tab')
    }
  }

  function placeDraft(text: string): void {
    editor.setContent(text, 'text')
    syncDraft()
    editor.run(focusCommand('end'))
  }

  function pickSlash(action: NonNullable<PaletteRow['slash']>, via: 'enter' | 'tab'): void {
    if (via === 'tab') {
      placeDraft(action.tab)
      return
    }
    placeDraft(action.fill)
    if (action.submit) submit()
  }

  function pickRow(row: PaletteRow, via: 'enter' | 'tab'): void {
    if (row.slash !== undefined) {
      if (row.disabled === true && via === 'enter') return
      pickSlash(row.slash, via)
      return
    }
    if (via === 'tab') return
    paletteOpen.set(false)
    syncCapture()
    pickAddRow(row)
  }

  function pickAddRow(row: PaletteRow): void {
    if (row.id === 'compose:file') {
      props.onAddAttachments?.()
      return
    }
    if (row.id.startsWith('skill:')) {
      insertChipRow('skill', row.id.slice('skill:'.length))
      return
    }
    if (row.id.startsWith('mcp:')) {
      insertChipRow('mcp', row.id.slice('mcp:'.length))
      return
    }
    const control = controls().find((candidate) => candidate.id === row.id)
    if (control === undefined) return
    props.onSelectControl?.(control.id, control.current === 'on' ? 'off' : 'on')
  }

  function insertChipRow(kind: 'skill' | 'mcp', name: string): void {
    insertPromptChip(editor, kind, name, name)
    syncDraft()
    editor.focus()
  }

  return (
    <View style={{ width: '100%' }}>
      <View style={{ position: 'relative', zIndex: 40 }}>
        <If when={paletteVisible()}>
          {() => (
            <ComposerPalette
              open
              groups={shownGroups}
              highlightedId={() => activeRow()?.id}
              onPick={(row) => pickRow(row, 'enter')}
              onClose={() => {
                if (slashOpen()) slashMuted.set(true)
                else paletteOpen.set(false)
                syncCapture()
              }}
            />
          )}
        </If>
      </View>

      <View
        testID="composer"
        onFileDragEnter={() => dragOver.set(true)}
        onFileDragLeave={() => dragOver.set(false)}
        onFileDrop={(event) => {
          dragOver.set(false)
          const uris = event.uris.filter((uri) => uri.startsWith('file:'))
          if (uris.length > 0) props.onDropFiles?.(uris)
        }}
        style={{
          position: 'relative',
          zIndex: 1,
          borderWidth: 1,
          borderColor: dragOver() ? color('cp-accent') : color('cp-edge'),
          borderRadius: points('cp-radius'),
          backgroundColor: color('cp-input-surface'),
          boxShadow: raw('cp-input-lift'),
          overflow: 'hidden',
        }}
      >
        {attachments().length === 0 ? null : (
          <View
            testID="composer-attachments"
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 10, paddingTop: 8 }}
          >
            {attachments().map((attachment) => (
              <View
                testID={`composer-attachment-${attachment.id}`}
                style={{
                  maxWidth: 220,
                  height: 24,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingLeft: 6,
                  paddingRight: 3,
                  borderRadius: 6,
                  backgroundColor: color('cp-hover'),
                }}
              >
                {attachment.kind === 'image' && attachment.previewData !== undefined ? (
                  <View
                    testID={`composer-attachment-preview-${attachment.id}`}
                    role="button"
                    accessibilityLabel={`预览 ${attachment.name}`}
                    onPress={() => previewImage.set(attachment.previewData ?? null)}
                    style={{ width: 18, height: 18 }}
                  >
                    <Image src={attachment.previewData} style={{ width: 18, height: 18, borderRadius: 4 }} />
                  </View>
                ) : (
                  <Icon
                    name={attachment.kind === 'image' ? 'Image' : 'Paperclip'}
                    color={color('cp-ink-muted')}
                    size={12}
                  />
                )}
                <Text style={{ fontSize: 12, lineHeight: 16, color: color('cp-ink'), maxWidth: 160, numberOfLines: 1 }}>
                  {attachment.name}
                </Text>
                <View
                  testID={`composer-attachment-remove-${attachment.id}`}
                  role="button"
                  accessibilityLabel={`移除 ${attachment.name}`}
                  onPress={() => props.onRemoveAttachment?.(attachment.id)}
                  style={{ width: 18, height: 18, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Icon name="X" color={color('cp-ink-muted')} size={11} />
                </View>
              </View>
            ))}
          </View>
        )}

        <RichEditor
          testID="composer-editor"
          editor={editor}
          pasteMaxSize={50 * 1024 * 1024}
          onPasteFiles={(event) => {
            const files = event.paste.files.map((file) => ({ name: file.name, mime: file.mime, data: file.data }))
            props.onPasteAttachments?.(
              files,
              event.paste.tooLarge.map((file) => file.name),
            )
          }}
          ref={(ref) => editorRef.set(ref ?? null)}
          placeholder={props.placeholder ?? '问我任何问题，输入 / 使用命令'}
          style={{ minHeight: 65, maxHeight: 208 }}
          styles={{
            root: { fontSize: points('cp-font-editor'), color: color('cp-ink') },
            content: {
              paddingTop: points('cp-pad-top'),
              paddingHorizontal: points('cp-pad-x'),
              paddingBottom: 0,
              lineHeight: points('cp-font-editor') * 1.625,
            },
            placeholder: { color: color('cp-placeholder'), fontSize: points('cp-font'), lineHeight: 24 },
          }}
        />

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: points('cp-control-gap'),
            paddingTop: points('cp-pad-mid'),
            paddingHorizontal: points('cp-inset'),
            paddingBottom: points('cp-inset'),
          }}
        >
          {props.addHidden === true ? null : (
            <ToolButton
              icon="Plus"
              label="添加内容"
              testID="composer-plus"
              active={paletteOpen() && !slashOpen()}
              onPress={() => {
                slashMuted.set(true)
                paletteOpen.update((held) => !held)
                refreshSlashState()
              }}
            />
          )}

          {props.leading}

          <PermissionPicker
            controls={controls}
            pending={pending}
            onSelect={(controlId, value) => props.onSelectControl?.(controlId, value)}
          />

          <ModeChips controls={controls} onSelect={(controlId, value) => props.onSelectControl?.(controlId, value)} />

          <View style={{ flex: 1 }} />

          {props.gaugeHidden === true ? null : (
            <ContextGauge usage={() => props.usage?.()} openRequest={props.contextOpenRequest} />
          )}

          <ModelPicker
            controls={controls}
            pending={pending}
            openRequest={props.controlsOpenRequest}
            onSelect={(controlId, value) => props.onSelectControl?.(controlId, value)}
          />

          {props.submitHidden === true ? null : (
            <SubmitButton
              active={active() || props.running === true}
              running={props.running === true}
              onPress={press}
            />
          )}
        </View>
      </View>

      {props.showContext === false ? null : (
        <View
          testID="composer-context"
          style={{
            position: 'relative',
            zIndex: 0,
            marginTop: -points('cp-radius'),
            paddingTop: points('cp-radius') + points('cp-pad-mid') / 2,
            paddingBottom: points('cp-pad-mid') / 2,
            paddingLeft: points('cp-inset'),
            paddingRight: points('cp-inset'),
            minHeight: points('cp-control') + points('cp-pad-mid') + points('cp-radius'),
            flexDirection: 'row',
            alignItems: 'center',
            gap: points('cp-control-gap'),
            backgroundColor: color('cp-shelf'),
            borderBottomLeftRadius: points('cp-radius'),
            borderBottomRightRadius: points('cp-radius'),
          }}
        >
          <ContextBar
            workspaceName={() => props.workspaceName}
            workspaces={() => props.workspaces}
            activeWorkspaceId={() => props.activeWorkspaceId ?? null}
            branch={() => props.branch?.() ?? null}
            branches={() => props.branches?.() ?? []}
            onSelectWorkspace={props.onSelectWorkspace}
            onAddWorkspace={props.onAddWorkspace}
            onSelectBranch={props.onSelectBranch}
            onCreateBranch={props.onCreateBranch}
          />
        </View>
      )}
      {previewImage() === null ? null : (
        <Overlay
          class="inset-0"
          onPressOutside={() => previewImage.set(null)}
          onCancel={() => previewImage.set(null)}
          style={{ backgroundColor: 'rgb(0 0 0 / 0.88)' }}
        >
          <View
            testID="composer-image-preview"
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
            onPress={() => previewImage.set(null)}
          >
            <Image
              src={previewImage() ?? ''}
              accessibilityLabel="附件图片预览"
              style={{ maxWidth: '92%', maxHeight: '92%', borderRadius: points('radius-md') }}
            />
          </View>
          <View
            testID="composer-image-preview-close"
            role="button"
            accessibilityLabel="关闭图片预览"
            onPress={() => previewImage.set(null)}
            style={{
              position: 'absolute',
              top: 16,
              right: 16,
              width: 32,
              height: 32,
              borderRadius: 999,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgb(255 255 255 / 0.12)',
            }}
          >
            <Icon name="X" color="#ffffff" size={18} />
          </View>
        </Overlay>
      )}
    </View>
  )
}

function SubmitButton(props: { readonly active: boolean; readonly running: boolean; readonly onPress: () => void }) {
  return (
    <View
      testID="composer-submit"
      role="button"
      accessibilityLabel={props.running ? '停止' : '发送'}
      onPress={props.onPress}
      hoverStyle={props.active ? { backgroundColor: color('cp-accent-hover') } : undefined}
      activeStyle={props.active ? { transform: [{ scale: 0.96 }] } : undefined}
      style={{
        width: points('cp-control'),
        height: points('cp-control'),
        flexShrink: 0,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: props.active ? color('cp-accent') : color('cp-accent-idle'),
        boxShadow: props.active
          ? `inset 0 1px 0 color-mix(in srgb, ${color('cp-accent-foreground')} 28%, transparent), 0 1px 2px color-mix(in srgb, ${color('cp-accent')} 32%, transparent)`
          : 'none',
        cursor: props.active ? 'pointer' : 'default',
        transitionProperty: 'background-color, transform',
        transitionDuration: 140,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <Icon name={props.running ? 'Square' : 'ArrowUp'} color={color('cp-accent-foreground')} />
    </View>
  )
}

function ToolButton(props: {
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly label: string
  readonly testID: string
  readonly active: boolean
  readonly onPress: () => void
}) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.active }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('cp-input-hover') }}
      style={{
        width: points('cp-pill'),
        height: points('cp-pill'),
        flexShrink: 0,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: props.active ? color('cp-input-hover') : 'transparent',
      }}
    >
      <Icon name={props.icon} color={props.active ? color('cp-ink') : color('cp-ink-muted')} />
    </View>
  )
}

function ModeChips(props: {
  readonly controls: () => readonly SessionConfigControl[]
  readonly onSelect: (controlId: string, value: string) => void
}) {
  const active = () => props.controls().filter((control) => control.purpose === 'mode' && control.current === 'on')
  return (
    <>
      {active().length === 0 ? null : (
        <View style={{ width: 1, height: 16, alignSelf: 'center', backgroundColor: color('cp-hairline') }} />
      )}
      {active().map((control) => (
        <View
          testID={`composer-mode-chip-${control.id}`}
          role="button"
          accessibilityLabel={`退出${control.label}`}
          onPress={() => props.onSelect(control.id, 'off')}
          hoverStyle={{ backgroundColor: color('cp-input-hover') }}
          style={{
            height: points('cp-pill'),
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: points('cp-pill-gap'),
            paddingLeft: points('cp-pill-lead'),
            paddingRight: points('cp-pill-trail'),
            borderRadius: 999,
          }}
        >
          <Icon name={control.id === 'goal' ? 'Goal' : 'Siren'} color={color('cp-ink-muted')} />
          <Text style={{ fontSize: 13, lineHeight: 13, color: color('cp-ink-muted') }}>{control.label}</Text>
        </View>
      ))}
    </>
  )
}

function ContextBar(props: {
  readonly workspaceName: () => string | null
  readonly workspaces: () => readonly { readonly id: string; readonly name: string }[] | undefined
  readonly activeWorkspaceId: () => string | null
  readonly branch: () => string | null
  readonly branches: () => readonly string[]
  readonly onSelectWorkspace: ((workspaceId: string) => void) | undefined
  readonly onAddWorkspace: (() => void) | undefined
  readonly onSelectBranch: ((branch: string) => void) | undefined
  readonly onCreateBranch: ((branch: string) => void) | undefined
}) {
  return (
    <>
      {props.workspaces() === undefined ? (
        <>
          <Icon name="FolderClosed" color={color('cp-ink-muted')} />
          <Text
            testID="composer-context-label"
            style={{ fontSize: 13, lineHeight: 19.5, color: color('cp-ink-muted') }}
          >
            {props.workspaceName() ?? '选择项目'}
          </Text>
        </>
      ) : (
        <WorkspacePicker
          currentId={props.activeWorkspaceId()}
          choices={props.workspaces() ?? []}
          onChoose={(workspaceId) => props.onSelectWorkspace?.(workspaceId)}
          onBrowse={() => props.onAddWorkspace?.()}
        />
      )}

      {props.branch() === null ? null : (
        <BranchPicker
          branch={props.branch() ?? ''}
          branches={props.branches()}
          onSwitch={(branch) => props.onSelectBranch?.(branch)}
          onCreate={(branch) => props.onCreateBranch?.(branch)}
        />
      )}
    </>
  )
}
