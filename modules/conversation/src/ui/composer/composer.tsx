import { Icon } from '@poietica/ui/controls'
import type { WorktreeUiCheckout } from '@poietica/workspace/contract'
import { effect, type JSX, keymap, Overlay, reduceMotion, signal, Text, token, View, type ViewRef } from 'nsh'
import {
  createRichEditor,
  defineExtension,
  focus as focusCommand,
  RichEditor,
  RichEditorPlugin,
  type RichEditorRef,
} from 'nsh/base'
import { Button, Checkbox, Tooltip } from 'nsh-ui'
import { openComposerContextMenu } from './composer-context-menu'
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
import { ImageTile } from './image-tile'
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

export interface ComposerImagePreview {
  readonly src: string
  readonly alt?: string
}

export type ComposerDelivery = 'turn' | 'steer' | 'followUp'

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
  readonly onSubmit?: (text: string, skills: readonly string[], deliverAs: ComposerDelivery) => void
  readonly onStop?: () => void
  readonly onDraftChange?: (text: string) => void
  readonly attachments?: () => readonly ComposerAttachment[]
  readonly onAddAttachments?: () => void
  readonly onRemoveAttachment?: (attachmentId: string) => void
  readonly onOpenImage?: (images: readonly ComposerImagePreview[], index: number) => void
  readonly onPasteAttachments?: (files: readonly ComposerPastedFile[], tooLarge: readonly string[]) => void
  readonly onDropFiles?: (uris: readonly string[]) => void
  readonly focusRequest?: () => number
  readonly leading?: JSX.Element
  readonly addHidden?: boolean
  readonly gaugeHidden?: boolean
  readonly submitHidden?: boolean
  readonly worktree?: ComposerWorktreeProps
}

const NO_CONTROLS: readonly SessionConfigControl[] = []

export interface ComposerWorktreeProps {
  readonly checkout: () => WorktreeUiCheckout
  readonly request: () => { readonly from: string | null; readonly name: string | null } | null
  readonly onToggle: (checked: boolean) => void
}

function WorktreeToggle(props: { readonly worktree: ComposerWorktreeProps }) {
  const checkout = (): WorktreeUiCheckout => props.worktree.checkout()
  const requested = (): boolean => props.worktree.request() !== null
  return (
    <If when={checkout().state === 'ready'}>
      <View testID="composer-worktree" style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
        <View
          tooltip={
            <Tooltip>在独立的工作树中运行本对话：发送后基于当前 Git 分支新建分支，修改和提交不影响工作区目录</Tooltip>
          }
        >
          <Checkbox
            testID="composer-worktree-toggle"
            size="sm"
            checked={requested()}
            disabled={checkout().state !== 'ready'}
            onChange={({ checked }) => props.worktree.onToggle(checked)}
            class="h-auto px-1 font-normal"
            labelClass="items-center gap-1.5"
          >
            <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('muted-foreground') }}>新建工作树</Text>
          </Checkbox>
        </View>
      </View>
    </If>
  )
}

export function Composer(props: ComposerProps) {
  const hasText = signal(false)
  const paletteOpen = signal(false)
  const draftText = signal(props.draft ?? '')
  const slashHighlighted = signal(0)
  const keyboardHighlight = signal(false)
  const slashMuted = signal(false)
  const dragOver = signal(false)
  const composerWidth = signal(0)
  let composerAnchor: ViewRef | null = null
  const editorRef = signal<RichEditorRef | null>(null)
  const controls = (): readonly SessionConfigControl[] => props.controls?.() ?? NO_CONTROLS
  const pending = (): boolean => props.controlsPending?.() === true
  const attachments = (): readonly ComposerAttachment[] => props.attachments?.() ?? []
  const imageAttachments = (): readonly ComposerAttachment[] =>
    attachments().filter((attachment) => attachment.kind === 'image')
  const openImageAttachment = (attachmentId: string): void => {
    const images: ComposerImagePreview[] = []
    let index = 0
    for (const attachment of imageAttachments()) {
      if (attachment.previewData === undefined) continue
      if (attachment.id === attachmentId) index = images.length
      images.push({ src: attachment.previewData, alt: attachment.name })
    }
    if (images.length === 0) return
    props.onOpenImage?.(images, index)
  }
  let navPlugin: RichEditorPlugin
  let lastSlashKey: string | null = null
  let lastSyncedRevision = -1

  const syncDraft = (): ComposerDraftRead => {
    const draft = readComposerDraft(editor)
    lastSyncedRevision = editor.revision
    hasText.set(draft.text.trim().length > 0)
    draftText.set(draft.text)
    refreshSlashState()
    props.onDraftChange?.(draft.text)
    return draft
  }

  const submit = (queued = false) => {
    const disabled = props.disabled === true || props.workspaceName === null
    if (disabled) return
    const draft = readComposerDraft(editor)
    const text = draft.text.trim()
    if (text === '' && attachments().length === 0) return
    const deliverAs: ComposerDelivery = props.running === true || queued ? 'followUp' : 'turn'
    editor.setContent('', 'text')
    lastSyncedRevision = editor.revision
    hasText.set(false)
    draftText.set('')
    refreshSlashState()
    props.onDraftChange?.('')
    props.onSubmit?.(text, draft.skills, deliverAs)
  }

  const plugin = new RichEditorPlugin('composer-keys').captureKeys(['Enter', 'Mod-Enter'], (key) =>
    submitOrPickRow(isQueuedKey(key)),
  )
  plugin.capturing = true
  navPlugin = new RichEditorPlugin('composer-nav').captureKeys(['ArrowUp', 'ArrowDown', 'Tab', 'Escape'], (key) =>
    routeEditorKey(key),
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
  editor.on('update', syncDraftFromEditor)
  restoreInitialFileChips()
  refreshSlashState()

  function syncDraftFromEditor(): void {
    if (editor.revision === lastSyncedRevision) return
    const draft = syncDraft()
    reconcileFileAttachments(draft)
  }

  function restoreInitialFileChips(): void {
    if (!editor.isFocused) editor.run(focusCommand('end'))
    if (insertMissingFileChips()) syncDraft()
  }

  function syncNewFileChips(): void {
    if (!attachments().some((attachment) => attachment.kind === 'file')) return
    if (!editor.isFocused) editor.run(focusCommand('end'))
    if (insertMissingFileChips()) lastSyncedRevision = editor.revision
  }

  function insertMissingFileChips(): boolean {
    let inserted = false
    for (const attachment of attachments()) {
      if (attachment.kind !== 'file') continue
      if (insertPromptChip(editor, 'file', attachment.id, attachment.name)) inserted = true
    }
    return inserted
  }

  function resetEditorContent(content: string): void {
    editor.setContent(content, 'text')
    editor.run(focusCommand('end'))
    syncDraft()
    if (insertMissingFileChips()) lastSyncedRevision = editor.revision
  }

  function reconcileFileAttachments(draft: ComposerDraftRead): void {
    for (const attachment of attachments()) {
      if (attachment.kind !== 'file') continue
      if (!draft.files.includes(attachment.id)) props.onRemoveAttachment?.(attachment.id)
    }
  }

  let handledSlashCommands: readonly ComposerCommand[] | null = null
  effect(() => {
    const commands = props.slashCommands?.() ?? []
    if (commands === handledSlashCommands) return
    handledSlashCommands = commands
    let active = true
    void Promise.resolve().then(() => {
      if (active) refreshSlashState()
    })
    return () => {
      active = false
    }
  })

  let handledDraftRevision = props.draftRevision?.() ?? 0
  effect(() => {
    const revision = props.draftRevision?.() ?? 0
    if (revision === handledDraftRevision) return
    handledDraftRevision = revision
    let active = true
    void Promise.resolve().then(() => {
      if (active) resetEditorContent(props.draft ?? '')
    })
    return () => {
      active = false
    }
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
    let active = true
    void Promise.resolve().then(() => {
      if (active) resetEditorContent(props.draft ?? '')
    })
    return () => {
      active = false
    }
  })

  effect(() => {
    attachments()
    let disposed = false
    void Promise.resolve().then(() => {
      if (!disposed) syncNewFileChips()
    })
    return () => {
      disposed = true
    }
  })

  let lastPaletteVisible = false
  effect(() => {
    const visible = paletteVisible()
    if (visible === lastPaletteVisible) return
    lastPaletteVisible = visible
    if (!visible) return
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      slashHighlighted.set(0)
      keyboardHighlight.set(false)
    })
    return () => {
      active = false
    }
  })

  const drafted = () => hasText() || attachments().length > 0
  const blocked = () => props.workspaceName === null || props.disabled === true
  const canCancel = () => props.running === true && !drafted()
  const submitDisabled = () => blocked() || (!drafted() && props.running !== true)
  const press = () => {
    if (canCancel()) props.onStop?.()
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
        rows: [{ id: 'compose:file', icon: 'Paperclip', label: '添加文件', hint: keymap.label('mod+u') }],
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
      keyboardHighlight.set(false)
      if (entering) {
        slashMuted.set(false)
        paletteOpen.set(false)
      }
    }
    syncCapture()
  }

  function isQueuedKey(key: string): boolean {
    return /(?:mod|ctrl|meta)/i.test(key)
  }

  function submitOrPickRow(queued = false): void {
    if (paletteVisible()) {
      const row = activeRow()
      if (row !== undefined) {
        pickRow(row, 'enter')
        return
      }
    }
    submit(queued)
  }

  function moveHighlight(key: 'ArrowUp' | 'ArrowDown'): void {
    const count = shownRows().length
    if (count === 0) return
    if (!keyboardHighlight()) {
      keyboardHighlight.set(true)
      slashHighlighted.set(key === 'ArrowUp' ? count - 1 : 0)
      return
    }
    slashHighlighted.update((at) => (at + (key === 'ArrowDown' ? 1 : -1) + count) % count)
  }

  function routeEditorKey(key: string): void {
    if (key === 'Escape') {
      if (slashOpen()) slashMuted.set(true)
      else paletteOpen.set(false)
      syncCapture()
      editor.focus()
      return
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      moveHighlight(key)
      return
    }
    if (key === 'Tab') {
      const row = activeRow()
      if (row !== undefined) pickRow(row, 'tab')
    }
  }

  function placeDraft(text: string): void {
    resetEditorContent(text)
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

  const closePalette = (): void => {
    if (slashOpen()) slashMuted.set(true)
    else paletteOpen.set(false)
    syncCapture()
  }

  return (
    <View style={{ width: '100%' }}>
      <View
        ref={(ref) => {
          composerAnchor = ref
        }}
        style={{ width: 1, height: 1, pointerEvents: 'none' }}
      />
      <If when={paletteVisible()}>
        {() => (
          <>
            <Overlay class="inset-0" onCancel={closePalette}>
              <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} onPress={closePalette} />
            </Overlay>
            <Overlay
              anchor={composerAnchor}
              placement="top"
              align="start"
              offset={8}
              onCancel={closePalette}
              style={{ width: composerWidth() }}
            >
              <ComposerPalette
                open
                groups={shownGroups}
                highlightedId={() => (keyboardHighlight() ? activeRow()?.id : undefined)}
                onPick={(row) => pickRow(row, 'enter')}
                onClose={closePalette}
              />
            </Overlay>
          </>
        )}
      </If>

      <View
        testID="composer"
        onLayout={(event) => composerWidth.set(event.bounds.size.width)}
        onFileDragEnter={() => dragOver.set(true)}
        onFileDragLeave={() => dragOver.set(false)}
        onFileDrop={(event) => {
          dragOver.set(false)
          const uris = event.uris.filter((uri) => uri.startsWith('file:'))
          if (uris.length > 0) props.onDropFiles?.(uris)
        }}
        class="shadow-input-lift dark:shadow-input-lift-dark"
        style={{
          position: 'relative',
          zIndex: 1,
          borderWidth: 1,
          borderColor: dragOver() ? token('primary') : token('cp-edge'),
          borderRadius: token('radius-xl'),
          borderCurve: 'continuous',
          backgroundColor: token('cp-input-surface'),
          overflow: 'hidden',
        }}
      >
        {imageAttachments().length === 0 ? null : (
          <View
            testID="composer-attachments"
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: token('cp-control-gap'),
              paddingTop: token('cp-pad-top'),
              paddingHorizontal: token('cp-pad-x'),
              paddingBottom: 0,
            }}
          >
            <Each of={imageAttachments()} key={(attachment) => attachment.id}>
              {(attachment) => (
                <ComposerImageTile
                  attachment={attachment}
                  onRemove={() => props.onRemoveAttachment?.(attachment().id)}
                  onOpen={() => openImageAttachment(attachment().id)}
                />
              )}
            </Each>
          </View>
        )}

        <View onContextMenu={(event) => openComposerContextMenu(event, editor, () => editorRef()?.focus())}>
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
              root: { fontSize: token('cp-font-label'), color: token('foreground') },
              content: {
                paddingTop: token('cp-pad-top'),
                paddingHorizontal: token('cp-pad-x'),
                paddingBottom: 0,
                lineHeight: token('cp-font-label') * 1.625,
              },
              placeholder: { color: token('cp-placeholder'), fontSize: token('cp-font'), lineHeight: 24 },
            }}
          />
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: token('cp-control-gap'),
            paddingTop: token('cp-pad-mid'),
            paddingHorizontal: token('cp-inset'),
            paddingBottom: token('cp-inset'),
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
              active={!blocked() && (drafted() || props.running === true)}
              stop={canCancel()}
              disabled={submitDisabled()}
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
            marginTop: -token('radius-xl'),
            paddingTop: token('radius-xl') + token('cp-pad-mid') / 2,
            paddingBottom: token('cp-pad-mid') / 2,
            paddingLeft: token('cp-inset'),
            paddingRight: token('cp-inset'),
            minHeight: token('cp-control') + token('cp-pad-mid') + token('radius-xl'),
            flexDirection: 'row',
            alignItems: 'center',
            gap: token('cp-control-gap'),
            backgroundColor: token('sunken'),
            borderBottomLeftRadius: token('radius-xl'),
            borderBottomRightRadius: token('radius-xl'),
            borderCurve: 'continuous',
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
            worktree={props.worktree}
          />
        </View>
      )}
    </View>
  )
}

function ComposerImageTile(props: {
  readonly attachment: () => ComposerAttachment
  readonly onRemove: () => void
  readonly onOpen: () => void
}) {
  const hovered = signal(false)
  const focused = signal(false)
  const shown = (): boolean => hovered() || focused()
  const image = () => props.attachment()
  return (
    <View
      testID={`composer-attachment-${image().id}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onFocusIn={() => focused.set(true)}
      onFocusOut={() => focused.set(false)}
      style={{ position: 'relative', width: 64, height: 64 }}
    >
      <ImageTile
        testID={`composer-attachment-preview-${image().id}`}
        label={`预览 ${image().name}`}
        name={image().name}
        previewData={image().previewData}
        onPress={props.onOpen}
      />
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        testID={`composer-attachment-remove-${image().id}`}
        accessibilityLabel={`移除 ${image().name}`}
        class="h-auto rounded-full p-0 font-normal corner-round"
        onPress={props.onRemove}
        hoverStyle={{ backgroundColor: token('cp-tile-badge-hover') }}
        style={{
          position: 'absolute',
          top: token('cp-tile-inset'),
          right: token('cp-tile-inset'),
          width: 20,
          height: 20,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          padding: 0,
          backgroundColor: token('cp-tile-badge-face'),
          opacity: shown() ? 1 : 0,
          pointerEvents: shown() ? 'auto' : 'none',
          transitionProperty: 'opacity',
          transitionDuration: reduceMotion() ? 0 : 140,
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      >
        <Icon name="X" color={token('cp-tile-badge-ink')} size={12} />
      </Button>
    </View>
  )
}

function SubmitButton(props: {
  readonly active: boolean
  readonly stop: boolean
  readonly disabled: boolean
  readonly onPress: () => void
}) {
  return (
    <Button
      variant="ghost"
      testID="composer-submit"
      accessibilityLabel={props.stop ? '停止生成' : '发送'}
      accessibilityState={{ disabled: props.disabled }}
      class="rounded-full p-0 font-normal corner-round"
      onPress={() => {
        if (props.disabled) return
        props.onPress()
      }}
      hoverStyle={props.active ? { backgroundColor: token('cp-accent-hover') } : undefined}
      activeStyle={props.active ? { transform: [{ scale: 0.96 }] } : undefined}
      style={{
        width: token('cp-control'),
        height: token('cp-control'),
        flexShrink: 0,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        backgroundColor: props.active ? token('primary') : token('cp-accent-idle'),
        boxShadow: props.active
          ? `inset 0 1px 0 color-mix(in srgb, ${token('primary-foreground')} 28%, transparent), 0 1px 2px color-mix(in srgb, ${token('primary')} 32%, transparent)`
          : 'none',
        transitionProperty: 'background-color, transform',
        transitionDuration: reduceMotion() ? 0 : 140,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <View
        style={{
          opacity: props.active ? 1 : 0.5,
          transitionProperty: 'opacity',
          transitionDuration: reduceMotion() ? 0 : 140,
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      >
        <Icon name={props.stop ? 'Square' : 'ArrowUp'} color={token('primary-foreground')} />
      </View>
    </Button>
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
    <Button
      variant="ghost"
      size="sm"
      iconOnly
      testID={props.testID}
      accessibilityLabel={props.label}
      expanded={props.active}
      class="h-auto rounded-full p-0 font-normal corner-round"
      style={{
        width: token('cp-pill'),
        height: token('cp-pill'),
        flexShrink: 0,
        backgroundColor: props.active ? token('cp-input-hover') : 'transparent',
      }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: token('cp-input-hover') }}
    >
      <Icon name={props.icon} color={props.active ? token('foreground') : token('muted-foreground')} />
    </Button>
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
        <View
          style={{
            width: (token('cp-px') * 4) / 3,
            height: token('cp-icon'),
            alignSelf: 'center',
            backgroundColor: token('cp-mode-chip-rule'),
          }}
        />
      )}
      {active().map((control) => (
        <ModeChip control={control} onRemove={() => props.onSelect(control.id, 'off')} />
      ))}
    </>
  )
}

function ModeChip(props: { readonly control: SessionConfigControl; readonly onRemove: () => void }) {
  const hovering = signal(false)
  return (
    <Button
      variant="ghost"
      testID={`composer-mode-chip-${props.control.id}`}
      accessibilityLabel={`退出${props.control.label}`}
      class="justify-start rounded-full px-0 py-0 font-normal corner-round"
      onPress={props.onRemove}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: token('cp-hover') }}
      style={{
        height: token('cp-pill'),
        flexShrink: 0,
        gap: token('cp-pill-gap'),
        paddingLeft: token('cp-pill-lead'),
        paddingRight: token('cp-pill-trail'),
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
      }}
    >
      <View
        style={{
          width: token('cp-icon'),
          height: token('cp-icon'),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <If
          when={hovering()}
          else={<Icon name={props.control.id === 'goal' ? 'Dartboard' : 'Siren'} color={token('muted-foreground')} />}
        >
          <View
            style={{
              width: token('cp-icon'),
              height: token('cp-icon'),
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: token('radius-full'),
              borderCurve: 'circular',
              backgroundColor: token('cp-ink-subtle'),
            }}
          >
            <Icon name="X" color={token('surface')} size={token('cp-icon') - 6} />
          </View>
        </If>
      </View>
      <Text
        style={{
          fontSize: 13,
          lineHeight: 13,
          color: hovering() ? token('foreground') : token('muted-foreground'),
        }}
      >
        {props.control.label}
      </Text>
    </Button>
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
  readonly worktree: ComposerWorktreeProps | undefined
}) {
  return (
    <>
      {props.workspaces() === undefined ? (
        <>
          <Icon name="Folder" color={token('muted-foreground')} />
          <Text
            testID="composer-context-label"
            style={{ fontSize: 13, lineHeight: 19.5, color: token('muted-foreground') }}
          >
            {props.workspaceName() ?? '选择工作区'}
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
      {props.worktree === undefined ? null : (
        <>
          <View style={{ flex: 1 }} />
          <WorktreeToggle worktree={props.worktree} />
        </>
      )}
    </>
  )
}
