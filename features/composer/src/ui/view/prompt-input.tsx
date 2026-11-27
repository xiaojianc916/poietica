/* 卡片框体与书架属这张卡自己：不经 conversation 的 surface.css，取用方（自动化）才能单靠 surface 入口拿到同一副框。 */
import '@poietica/conversation-kit/styles/composer-frame.css'

import { LexicalComposer } from '@lexical/react/LexicalComposer'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary'
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin'
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin'
import type { ChatStatus, PromptConfiguration } from '@poietica/conversation-kit/model'
import { type ComposerCommand, slashStateOf } from '@poietica/conversation-kit/model'
import {
  $createChipNode,
  ChipNode,
  type PromptChipValue,
  ResumeIcon,
  StopIcon,
  SubmitIcon,
  samePromptChip,
} from '@poietica/conversation-kit/primitives'
import { cn } from '@poietica/design-system'
import { invariant } from '@poietica/foundation'
import { type Contributed, FeatureScope, type UiKernel, useContributions, useKernel } from '@poietica/ui-kernel'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $nodesOfType,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_HIGH,
  type EditorState,
  KEY_ENTER_COMMAND,
  type LexicalEditor,
  PASTE_COMMAND,
  type RangeSelection,
} from 'lexical'
import type {
  ClipboardEvent,
  ComponentProps,
  ComponentType,
  DragEvent,
  FormEvent,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  Ref,
  RefObject,
} from 'react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  type ComposerInputHandler,
  type ComposerDraft as ContributedComposerDraft,
  composerActions,
  composerInputHandlers,
  type DraftAttachment,
} from '../../ui-api'
import {
  type AttachmentIntake,
  type ComposerAsset,
  composerAssetOf,
  isInlineAttachment,
  useAttachmentIntake,
} from '../attachment'
import { type ComposerStore, type Draft, NEW_THREAD_KEY } from '../composer-store'
import { type DraftProjection, type InlineChip, readDraftProjection } from '../draft-document'
import { draftThreadIdOf, ENTRY_DRAFT_KEY, useComposerDraftKey, useComposerStore } from '../drafts-context'
import { LiveComposersContext } from '../live-composers'
import {
  canSubmitDraft,
  type PendingPromptConfiguration,
  type PromptInputDraft,
  type PromptInputMessage,
} from '../prompt'
import {
  ComposerPalette,
  composerComposeGroup,
  type PaletteGroup,
  type PaletteRow,
  type PaletteVia,
  paletteKeyDown,
  paletteOptionId,
  useDismissOutside,
} from './composer-palette'
import { slashPaletteGroups } from './slash-palette'

const NO_ATTACHMENTS: readonly ComposerAsset[] = []
const NO_GROUPS: readonly PaletteGroup[] = []
const NO_INPUT_HANDLERS: readonly Contributed<ComposerInputHandler>[] = []

interface PromptInputActions {
  readonly setText: (text: string) => void
  readonly focusEditor: () => void
  readonly addAssets: (assets: readonly ComposerAsset[]) => void
  readonly removeAttachment: (assetToken: string) => void
  readonly removeConfiguration: (id: string) => void
  readonly openFilePicker: () => void
  readonly requestSubmit: () => void
  readonly togglePalette: () => void
}

const ActionsContext = createContext<PromptInputActions | null>(null)
const AttachmentsContext = createContext<readonly ComposerAsset[]>(NO_ATTACHMENTS)
const DraftContext = createContext<PromptInputDraft | null>(null)
const ContributedDraftContext = createContext<ContributedComposerDraft | null>(null)
/* 发送这一刻被挡住（还没选项目）。发送键不是 form 的孩子，读不到 shell 的闭包，所以经 context 传一格布尔。 */
const SubmitBlockedContext = createContext(false)

/* 输入框是带 listbox 弹层的 combobox（WAI-ARIA APG）：焦点留在编辑器上，活动项靠 aria-activedescendant 指过去。 */
export interface PaletteAria {
  readonly listboxId: string
  readonly expanded: boolean
  readonly activeId: string | undefined
}

const PaletteAriaContext = createContext<PaletteAria | null>(null)

export function usePromptInputPalette(): PaletteAria | null {
  return useContext(PaletteAriaContext)
}

export function usePromptInputActions(): PromptInputActions {
  const actions = useContext(ActionsContext)

  if (!actions) {
    invariant(false, 'PromptInput sub-components must be rendered inside <PromptInput>.')
  }

  return actions
}

export function usePromptInputAttachments(): readonly ComposerAsset[] {
  return useContext(AttachmentsContext)
}

export function usePromptInputDraft(): PromptInputDraft {
  const draft = useContext(DraftContext)

  if (!draft) {
    invariant(false, 'PromptInput sub-components must be rendered inside <PromptInput>.')
  }

  return draft
}

/** 必须在 FeatureScope 内渲染：useService 的访问控制按功能身份查。 */
export function ComposerContributedActions(): ReactNode {
  const contributions = useContributions(composerActions)
  const draft = useContext(ContributedDraftContext)

  if (draft === null) {
    return null
  }

  return contributions.flatMap(({ featureId, item }) => {
    const Component = item.component

    return [
      <FeatureScope featureId={featureId} key={item.id}>
        <Component draft={draft} />
      </FeatureScope>,
    ]
  })
}

/** 草稿归这张卡：外面写进来只能经过这条通道。 */
export interface PromptInputHandle {
  readonly setText: (text: string) => void
  readonly insertText: (text: string) => void
  readonly insertTextAndSubmit: (text: string) => void
  readonly attach: (
    assets: readonly ComposerAsset[],
    options?: { readonly text?: string; readonly submit?: boolean },
  ) => void
  readonly focus: () => void
  /** 撤回的那一句回来改：正文换掉草稿，附件并回去（图进托盘、文件记号落进正文），光标回输入框。 */
  readonly restore: (text: string, attachments: readonly DraftAttachment[]) => void
}

function inlineTokens(projection: DraftProjection): ReadonlySet<string> {
  return new Set(projection.inline.map((chip) => chip.assetToken))
}

/* 元素上下文点的是拾取到的元素，不是文件名。 */
function inlineChipOf(asset: ComposerAsset): InlineChip {
  return asset.context?.kind === 'browser-element'
    ? { kind: 'element', assetToken: asset.assetToken, label: asset.context.label }
    : { kind: 'file', assetToken: asset.assetToken, name: asset.filename }
}

/* 已经有的不再插：同一份字节落两枚记号，删掉一枚另一枚还挂着。 */
function $insertChip(value: PromptChipValue): void {
  const duplicate = $nodesOfType(ChipNode).some((node) => samePromptChip(node.value(), value))

  if (!duplicate) {
    $caret().insertNodes([$createChipNode(value), $createTextNode(' ')])
  }
}

/* 编辑器还没被聚焦过时选区是 null，插入点当场落在正文末尾。 */
function $caret(): RangeSelection {
  const selection = $getSelection()

  return $isRangeSelection(selection) ? selection : $getRoot().selectEnd()
}

/*
 * 交出正文之后清空编辑器。**必须同时清掉撤销栈**：这一步是 `editor.update()` 写进去的，
 * 装回历史之后它会成为可撤销的一步 —— 用户发送后按 Ctrl+Z 能把刚发出去的正文捞回来，
 * 那时再回车就是一次静默重发。清空历史让「发送」成为不可逆的边界。
 */
function clearDraft(editor: LexicalEditor): void {
  editor.update(() => {
    const root = $getRoot()

    root.clear()
    root.append($createParagraphNode())
  })
  editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined)
}

function replaceDraft(editor: LexicalEditor, text: string): void {
  editor.update(() => {
    const root = $getRoot()
    const paragraph = $createParagraphNode()

    root.clear()
    paragraph.append($createTextNode(text))
    root.append(paragraph)
    paragraph.selectEnd()
  })
}

function stateHasContent(state: EditorState): boolean {
  return state.read(() => $getRoot().getTextContent().trim().length > 0 || $nodesOfType(ChipNode).length > 0)
}

function hasEditorContent(editor: LexicalEditor): boolean {
  return stateHasContent(editor.getEditorState())
}

/** 一条消息里最多带几张图片：这一批加上草稿里已有的会超，就整批拒绝，不先收下再丢。 */
export const MAX_IMAGES_PER_SEND = 10

function mergeAssets(
  current: readonly ComposerAsset[],
  incoming: readonly ComposerAsset[],
  multiple: boolean,
  maxFiles: number | undefined,
): readonly ComposerAsset[] {
  const next = multiple ? [...current] : []

  for (const asset of incoming) {
    if (maxFiles !== undefined && next.length >= maxFiles) {
      break
    }

    /* 身份是内容摘要：同一张图挑两次就是同一张图。 */
    if (next.some((held) => held.assetToken === asset.assetToken)) {
      continue
    }

    next.push(asset)

    if (!multiple) {
      break
    }
  }

  return next
}

export interface PromptInputProps {
  readonly children?: ReactNode
  readonly className?: string | undefined
  readonly ref?: Ref<PromptInputHandle> | undefined
  readonly multiple?: boolean
  readonly maxFiles?: number
  readonly attachments?: boolean | undefined
  /** 只在挂载时写进编辑器一次，此后不再读；装回草稿也只发生一次。 */
  readonly initialText?: string | undefined
  readonly onChange?: ((text: string) => void) | undefined
  /**
   * 人开始写：编辑器（或框里的任何一处）拿到焦点、往框里拖进文件。打字与粘贴都要先有焦点，所以这两处就够了。
   * 每次都报，去重归调用方（对话页据此预热会话，性能方案 P4）。
   */
  readonly onEngage?: (() => void) | undefined
  readonly groups?: readonly PaletteGroup[] | undefined
  /**
   * 斜杠命令：给了（且非空）草稿敲下行首 `/` 就弹命令面板，代替加号面板；回车执行走的仍是 onSubmit，
   * 收信人照常按正文认命令。表是表面按此刻场所筛过的（不能用的不在里面）。
   * 缺席（自动化的输入框、提问面板）就没有这块面板，`/` 只是一个字。
   */
  readonly slashCommands?: readonly ComposerCommand[] | undefined
  readonly configuration?: readonly PromptConfiguration[] | undefined
  /** 缺席时这一格是字段而非消息框：Enter 只换行、没有提交、草稿不被消费。 */
  readonly onSubmit?: ((message: PromptInputMessage) => void) | undefined
  /**
   * 这一刻不允许提交（入口页还没选项目）。Enter 与表单提交一起挡住，草稿原样留在编辑器里 ——
   * 只把发送键画灰、Enter 却还能发，是最难解释的一种「禁用」。
   */
  readonly submitDisabled?: boolean | undefined
  /** 提交被挡（没选项目）时按了什么：叫一声就走，草稿原样留着。 */
  readonly onSubmitBlocked?: (() => void) | undefined
}

interface PromptInputShellProps extends PromptInputProps {
  readonly composer: ComposerStore | null
  readonly draftKey: string
  readonly initialDraft: Draft | undefined
  readonly threadId: string | null
}

export function PromptInput(props: PromptInputProps) {
  const composer = useComposerStore()
  const draftKey = useComposerDraftKey()
  const threadId = draftThreadIdOf(draftKey)
  /* 挂载那一刻的文档直接进 Lexical；晚到的盘上草稿由 usePromptDraftSync 再装。 */
  const [initialDraft] = useState(() => composer?.draft(threadId))

  const initialConfig = useMemo(
    () => ({
      ...(initialDraft?.document === undefined ? {} : { editorState: JSON.stringify(initialDraft.document) }),
      namespace: 'assistant-composer',
      nodes: [ChipNode],
      onError: (error: Error) => {
        throw error
      },
      theme: {},
    }),
    [initialDraft],
  )

  return (
    <LexicalComposer initialConfig={initialConfig}>
      {/* 挂在组合根而不是编辑器那一面：撤销栈属于「这个输入框」，谁用 PromptInput 都该有，与调用方传了哪些子件无关。 */}
      <HistoryPlugin />
      <PromptInputShell
        {...props}
        composer={composer}
        draftKey={draftKey}
        initialDraft={initialDraft}
        threadId={threadId}
      />
    </LexicalComposer>
  )
}

function PromptInputShell({
  attachments: acceptsAttachments = true,
  children,
  className,
  composer,
  configuration: carriedConfiguration = [],
  draftKey,
  groups,
  initialDraft,
  initialText,
  maxFiles,
  multiple = false,
  onChange,
  onEngage,
  onSubmit,
  ref,
  slashCommands,
  submitDisabled = false,
  threadId,
  onSubmitBlocked,
}: PromptInputShellProps) {
  const [editor] = useLexicalComposerContext()
  const intake = useAttachmentIntake()
  const kernel = useKernel()
  /* 初值直接读编辑器此刻的状态：装回草稿不触发更新监听器，取空会让它在首次编辑之前发不出去。 */
  const [draftText, setDraftText] = useState<DraftProjection>(() => editor.getEditorState().read(readDraftProjection))
  const [attachments, setAttachments] = useState<readonly ComposerAsset[]>(initialDraft?.assets ?? NO_ATTACHMENTS)
  const [pendingConfiguration, setPendingConfiguration] = useState<readonly PendingPromptConfiguration[]>(
    initialDraft?.configuration ?? [],
  )
  const [paletteOpened, setPaletteOpened] = useState(false)
  const [highlighted, setHighlighted] = useState(0)
  /* 斜杠面板被 Esc、点到框外或点加号压住了：压到草稿离开「行首 `/` 加名字」的样子、再进来为止 */
  const [slashMuted, setSlashMuted] = useState(false)
  const handoff = useRef({ attachments, configuration: pendingConfiguration })
  /* 监听器与命令只注册一次，回调却每次渲染都可能是新的。 */
  const report = useRef(onChange)
  const engage = useRef(onEngage)
  const submit = useRef(onSubmit)
  const blocked = useRef(submitDisabled)
  const blockedNotice = useRef(onSubmitBlocked)

  /*
   * 附件列表与配置的同步事实源是 handoff：提交那一刻要立刻知道册子收下了哪几份，不能等 React 提交。
   * 所有运行时写入都走 commitAttachments / commitConfiguration，连续两个事件在同一拍里也不会互相看不见；
   * State 只负责把它画出来。这里刻意不在渲染期回写 handoff —— 一次被丢弃的并发渲染会把刚收下的值冲回旧的。
   */
  const commitAttachments = useCallback(
    (
      next: readonly ComposerAsset[],
      configuration: readonly PendingPromptConfiguration[] = handoff.current.configuration,
    ) => {
      handoff.current = { attachments: next, configuration }
      setAttachments(next)
    },
    [],
  )

  /* 渲染期只读不写：这几个 ref 供事件与 Lexical 命令读最新回调，写放在提交后。 */
  useEffect(() => {
    report.current = onChange
    engage.current = onEngage
    submit.current = onSubmit
    blocked.current = submitDisabled
    blockedNotice.current = onSubmitBlocked
  })

  const listboxId = useId()
  /* HTML 不允许 form 嵌套（React 报 <form> cannot be a descendant of <form>），没有 onSubmit 时也没有提交语义，所以换成 div；
     断言成 'form' 只让 props 类型保持一套，运行时那个 div 由 instanceof 兜住。 */
  const Shell = (onSubmit === undefined ? 'div' : 'form') as 'form'
  const formRef = useRef<HTMLFormElement>(null)
  const queued = useRef(false)

  /* `requestSubmit` 只长在 form 上，直接调会 TypeError，先问壳是不是 form。 */
  const requestFormSubmit = useCallback(() => {
    const shell = formRef.current

    if (shell instanceof HTMLFormElement) {
      shell.requestSubmit()
    }
  }, [])

  const focusEditor = useCallback(() => {
    editor.focus()
  }, [editor])

  /* 草稿一变，面板三态回到起点：Esc 压住的只是这一份草稿。 */
  const rewindPalette = useCallback(() => {
    setPaletteOpened(false)
    setHighlighted(0)
  }, [])

  const draftReady = useDraftReady(composer)

  usePromptDraftSync({
    attachments,
    commitAttachments,
    composer,
    configuration: pendingConfiguration,
    draftReady,
    editor,
    handoff,
    initialDraft,
    initialText,
    report,
    setDraftText,
    threadId,
  })

  useEnterSubmit({ blocked, blockedNotice, editor, queued, requestFormSubmit, submit })

  const {
    addAssets,
    closePalette,
    commitConfiguration,
    contributedDraft,
    openFilePicker,
    removeAttachment,
    removeConfiguration,
    requestSubmit,
    setText,
    toggleConfiguration,
    togglePalette,
  } = usePromptEditing({
    commitAttachments,
    draftKey,
    editor,
    focusEditor,
    handoff,
    intake,
    kernel,
    maxFiles,
    multiple,
    ref,
    requestFormSubmit,
    rewindPalette,
    setHighlighted,
    setPaletteOpened,
    setPendingConfiguration,
    setSlashMuted,
  })

  /* 贡献的输入处理器：粘贴与拖放各走一遍，谁先吃掉谁负责 —— 返回 true 就跳过内置那条路。
   * 它们目前唯一的来源是附件（conversation 的粘贴 / 拖放入库）：不收附件的字段（自动化的指令）不接，
   * 否则往里面粘一张图会悄悄入库、再在正文里插一枚用不上的记号。 */
  const contributedInputHandlers = useContributions(composerInputHandlers)
  const inputHandlers = acceptsAttachments ? contributedInputHandlers : NO_INPUT_HANDLERS
  const { handleContributedDrop, handleContributedPaste } = usePromptPaste({
    contributedDraft,
    editor,
    inputHandlers,
  })

  const submitDraft = usePromptSubmit({
    blocked,
    blockedNotice,
    carriedConfiguration,
    commitAttachments,
    commitConfiguration,
    discardDraft: () => {
      composer?.setDocument(threadId, undefined, [], [])
    },
    editor,
    handoff,
    intake,
    queued,
    rewindPalette,
    setText,
    submit,
  })

  /* 拖文件走原生：HTML5 那条在 Windows 上收不到事件。 */
  useEffect(() => {
    if (intake === null) {
      return undefined
    }

    return intake.watchDrop(addAssets)
  }, [addAssets, intake])

  const actions = useMemo<PromptInputActions>(
    () => ({
      setText,
      focusEditor,
      addAssets,
      removeAttachment,
      removeConfiguration,
      openFilePicker,
      requestSubmit,
      togglePalette,
    }),
    [
      addAssets,
      focusEditor,
      openFilePicker,
      removeAttachment,
      removeConfiguration,
      requestSubmit,
      setText,
      togglePalette,
    ],
  )

  const hasText = draftText.text.trim().length > 0
  /* 留在册子里的（图片）只要在册就算数；内联的那些由正文里那枚记号说了算。 */
  const hasFiles = attachments.some((attachment) => !isInlineAttachment(attachment)) || draftText.inline.length > 0
  const draft = useMemo<PromptInputDraft>(
    () => ({
      hasText,
      hasFiles,
      requiresText: pendingConfiguration.length > 0,
      configuration: pendingConfiguration,
    }),
    [hasFiles, hasText, pendingConfiguration],
  )

  const { onFormKeyDown, onFormMouseDown, onPaletteKeyDown, paletteAria, paletteGroups, paletteOpen, pickRow } =
    usePromptPaletteView({
      acceptsAttachments,
      closePalette,
      draftText: draftText.text,
      editor,
      focusEditor,
      formRef,
      groups,
      highlighted,
      listboxId,
      openFilePicker,
      paletteOpened,
      pendingConfiguration,
      requestFormSubmit,
      setHighlighted,
      setPaletteOpened,
      setSlashMuted,
      setText,
      slashCommands,
      slashMuted,
      toggleConfiguration,
    })

  return (
    <PromptInputFrame
      actions={actions}
      addAssets={addAssets}
      attachments={attachments}
      className={className}
      contributedDraft={contributedDraft}
      draft={draft}
      engage={engage}
      formRef={formRef}
      handleContributedDrop={handleContributedDrop}
      handleContributedPaste={handleContributedPaste}
      highlighted={highlighted}
      inputHandlers={inputHandlers}
      intake={intake}
      listboxId={listboxId}
      onFormKeyDown={onFormKeyDown}
      onFormMouseDown={onFormMouseDown}
      onPaletteKeyDown={onPaletteKeyDown}
      onSubmit={submitDraft}
      paletteAria={paletteAria}
      paletteGroups={paletteGroups}
      paletteOpen={paletteOpen}
      pickRow={pickRow}
      setHighlighted={setHighlighted}
      shell={Shell}
      submitDisabled={submitDisabled}
    >
      {children}
    </PromptInputFrame>
  )
}

interface PromptInputFrameProps {
  readonly actions: PromptInputActions
  readonly addAssets: (incoming: readonly ComposerAsset[]) => void
  readonly attachments: readonly ComposerAsset[]
  readonly children: ReactNode
  readonly className: string | undefined
  readonly contributedDraft: ContributedComposerDraft
  readonly draft: PromptInputDraft
  readonly engage: RefObject<(() => void) | undefined>
  readonly formRef: RefObject<HTMLFormElement | null>
  readonly handleContributedDrop: (event: DragEvent<HTMLFormElement>) => Promise<boolean>
  readonly handleContributedPaste: (event: ClipboardEvent<HTMLFormElement>) => Promise<boolean>
  readonly highlighted: number
  readonly inputHandlers: readonly { readonly item: ComposerInputHandler }[]
  readonly intake: AttachmentIntake | null
  readonly listboxId: string
  readonly onFormKeyDown: (event: KeyboardEvent<HTMLFormElement>) => void
  readonly onFormMouseDown: (event: MouseEvent<HTMLFormElement>) => void
  readonly onPaletteKeyDown: (event: KeyboardEvent<HTMLFormElement>) => void
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
  readonly paletteAria: PaletteAria
  readonly paletteGroups: readonly PaletteGroup[]
  readonly paletteOpen: boolean
  readonly pickRow: (row: PaletteRow, via: PaletteVia) => void
  readonly setHighlighted: (value: number) => void
  readonly shell: 'form'
  readonly submitDisabled: boolean
}

/* 输入框的壳与事件面：拖放、粘贴、键盘与面板都挂在同一棵 DOM 上。 */
function PromptInputFrame({
  actions,
  addAssets,
  attachments,
  children,
  className,
  contributedDraft,
  draft,
  engage,
  formRef,
  handleContributedDrop,
  handleContributedPaste,
  highlighted,
  inputHandlers,
  intake,
  listboxId,
  onFormKeyDown,
  onFormMouseDown,
  onPaletteKeyDown,
  onSubmit,
  paletteAria,
  paletteGroups,
  paletteOpen,
  pickRow,
  setHighlighted,
  shell,
  submitDisabled,
}: PromptInputFrameProps) {
  const Shell = shell

  return (
    <ActionsContext value={actions}>
      <AttachmentsContext value={attachments}>
        <DraftContext value={draft}>
          <ContributedDraftContext value={contributedDraft}>
            <Shell
              className={cn('assistant-prompt-input', className)}
              data-slot="prompt-input"
              onDragOver={(event) => {
                /* 有贡献者接拖放时才允许落下；否则浏览器按默认处理（打开文件）。 */
                const droppable = inputHandlers.some(({ item }) => item.onDrop !== undefined)

                if (droppable) {
                  event.preventDefault()
                }
              }}
              onDrop={(event) => {
                engage.current?.()
                /* 落下必须先同步 preventDefault —— 异步回调里再补就晚了（默认动作早已发生）；只在真的有人接拖放时才拦。 */
                if (inputHandlers.some(({ item }) => item.onDrop !== undefined)) {
                  event.preventDefault()
                  void handleContributedDrop(event)
                }
              }}
              onFocus={() => engage.current?.()}
              onKeyDown={onFormKeyDown}
              onKeyDownCapture={onPaletteKeyDown}
              onMouseDown={onFormMouseDown}
              onPaste={(event) => {
                /* 只在剪贴板里真的有文件时拦：纯文本粘贴是编辑器的默认动作，拦下来等于把人打的一句话吃掉。
                   preventDefault 必须同步 —— 异步回调里再补就晚了。 */
                const carriesFiles = event.clipboardData.files.length > 0

                if (carriesFiles && inputHandlers.some(({ item }) => item.onPaste !== undefined)) {
                  event.preventDefault()
                  void handleContributedPaste(event)
                  return
                }

                /* 截图没有路径，所以它是唯一还经过字节的一条。 */
                const [pasted] = Array.from(event.clipboardData.files)

                if (intake === null || pasted === undefined) {
                  return
                }

                event.preventDefault()

                void pasted
                  .arrayBuffer()
                  .then((buffer) =>
                    intake.paste({
                      bytes: new Uint8Array(buffer),
                      filename: pasted.name,
                      mime: pasted.type === '' ? 'image/png' : pasted.type,
                    }),
                  )
                  .then(
                    (asset) => {
                      addAssets([asset])
                    },
                    () => {
                      /* 收不下就是没多出一张卡片，不打扰用户。 */
                    },
                  )
              }}
              onSubmit={onSubmit}
              ref={formRef}
            >
              <ComposerPalette
                groups={paletteGroups}
                highlighted={highlighted}
                isOpen={paletteOpen}
                listboxId={listboxId}
                onHighlight={setHighlighted}
                onPick={pickRow}
              />

              <PaletteAriaContext value={paletteAria}>
                <SubmitBlockedContext value={submitDisabled}>{children}</SubmitBlockedContext>
              </PaletteAriaContext>
            </Shell>
          </ContributedDraftContext>
        </DraftContext>
      </AttachmentsContext>
    </ActionsContext>
  )
}

/* 草稿恢复是否已经结束；没有 store（单测、单独渲染）时永远算未恢复。 */
function useDraftReady(composer: ComposerStore | null): boolean {
  const subscribe = useCallback(
    (listener: () => void) => composer?.store.subscribe(listener) ?? (() => undefined),
    [composer],
  )
  const read = useCallback(() => composer?.store.getState().entryReady ?? false, [composer])

  return useSyncExternalStore(subscribe, read, read)
}

/* 编辑器 → 草稿 store 的单向同步，以及盘上文档晚到时装回。 */
function usePromptDraftSync({
  attachments,
  commitAttachments,
  composer,
  configuration,
  draftReady,
  editor,
  handoff,
  initialDraft,
  initialText,
  report,
  setDraftText,
  threadId,
}: {
  readonly attachments: readonly ComposerAsset[]
  readonly commitAttachments: (
    next: readonly ComposerAsset[],
    configuration?: readonly PendingPromptConfiguration[],
  ) => void
  readonly composer: ComposerStore | null
  readonly configuration: readonly PendingPromptConfiguration[]
  readonly draftReady: boolean
  readonly editor: LexicalEditor
  readonly handoff: RefObject<PromptHandoff>
  readonly initialDraft: Draft | undefined
  readonly initialText: string | undefined
  readonly report: RefObject<((text: string) => void) | undefined>
  readonly setDraftText: (projection: DraftProjection) => void
  readonly threadId: string | null
}): void {
  /* 挂载时已经有文档：不再等盘上那一份。 */
  const seeded = useRef(
    initialDraft?.document !== undefined ||
      (initialDraft?.assets.length ?? 0) > 0 ||
      (initialDraft?.configuration.length ?? 0) > 0,
  )
  /* 人已经在编辑器里写过：后到的盘上草稿不能再盖掉它。 */
  const edited = useRef(false)

  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState }: { editorState: EditorState }) => {
        const projection = editorState.read(readDraftProjection)

        edited.current = true
        setDraftText(projection)
        report.current?.(projection.text)
        composer?.setDocument(
          threadId,
          stateHasContent(editorState) ? editorState.toJSON() : undefined,
          handoff.current.attachments,
          handoff.current.configuration,
        )
      }),
    [composer, editor, handoff, report, setDraftText, threadId],
  )

  /* 附件 / 配置变化不经过 Lexical 的 update 监听器，单独落一次。 */
  useEffect(() => {
    if (composer === null) return

    const document = hasEditorContent(editor) ? editor.getEditorState().toJSON() : undefined
    composer.setDocument(threadId, document, attachments, configuration)
  }, [attachments, composer, configuration, editor, threadId])

  /*
   * 盘上文档晚到（uiState 是异步读的）：只有人还没动手、且这一格还没有文档时才装。
   * 认不出的旧文档在 parseEditorState 里抛，按空草稿处理。
   */
  useEffect(() => {
    if (composer === null || !draftReady || edited.current || seeded.current) return

    const held = composer.draft(threadId)
    if (held.document === undefined && held.assets.length === 0 && held.configuration.length === 0) return

    if (held.document !== undefined) {
      try {
        editor.setEditorState(editor.parseEditorState(JSON.stringify(held.document)))
      } catch {
        return
      }
    }

    commitAttachments(held.assets, held.configuration)
    seeded.current = true
  }, [commitAttachments, composer, draftReady, editor, threadId])

  /* 非 store 调用方（测试、单独渲染）仍可以用 initialText 种一句正文。 */
  useEffect(() => {
    if (seeded.current || edited.current || initialText === undefined || initialText === '') return

    replaceDraft(editor, initialText)
    seeded.current = true
  }, [editor, initialText])
}

/* Enter 发送，Shift+Enter 换行，Ctrl/Cmd+Enter 排队（插话但不打断）；组词期间一律不碰。 */
function useEnterSubmit({
  blocked,
  blockedNotice,
  editor,
  queued,
  requestFormSubmit,
  submit,
}: {
  readonly blocked: RefObject<boolean>
  readonly blockedNotice: RefObject<(() => void) | undefined>
  readonly editor: LexicalEditor
  readonly queued: RefObject<boolean>
  readonly requestFormSubmit: () => void
  readonly submit: RefObject<((message: PromptInputMessage) => void) | undefined>
}): void {
  useEffect(
    () =>
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          /* 没有收信人时 Enter 就是换行：字段不是消息框。 */
          if (submit.current === undefined || event === null || event.shiftKey) {
            return false
          }

          /* 不许提交时把 Enter 吃掉：既不发出，也不在正文里插一个空行。 */
          if (blocked.current) {
            event.preventDefault()
            blockedNotice.current?.()
            return true
          }

          if (editor.isComposing()) {
            return false
          }

          event.preventDefault()
          queued.current = event.ctrlKey || event.metaKey
          requestFormSubmit()

          return true
        },
        COMMAND_PRIORITY_HIGH,
      ),
    [blocked, blockedNotice, editor, queued, requestFormSubmit, submit],
  )
}

interface PromptPaletteView {
  readonly onFormKeyDown: (event: KeyboardEvent<HTMLFormElement>) => void
  readonly onFormMouseDown: (event: MouseEvent<HTMLFormElement>) => void
  readonly onPaletteKeyDown: (event: KeyboardEvent<HTMLFormElement>) => void
  readonly paletteAria: PaletteAria
  readonly paletteGroups: readonly PaletteGroup[]
  readonly paletteOpen: boolean
  readonly pickRow: (row: PaletteRow, via: PaletteVia) => void
}

/* 加号面板与斜杠面板的合并视图：算组、压住/让位、键盘与选中都在这里。 */
function usePromptPaletteView({
  acceptsAttachments,
  closePalette,
  draftText,
  editor,
  focusEditor,
  formRef,
  groups,
  highlighted,
  listboxId,
  openFilePicker,
  paletteOpened,
  pendingConfiguration,
  requestFormSubmit,
  setHighlighted,
  setPaletteOpened,
  setSlashMuted,
  setText,
  slashCommands,
  slashMuted,
  toggleConfiguration,
}: {
  readonly acceptsAttachments: boolean
  readonly closePalette: () => void
  readonly draftText: string
  readonly editor: LexicalEditor
  readonly focusEditor: () => void
  readonly formRef: RefObject<HTMLFormElement | null>
  readonly groups: readonly PaletteGroup[] | undefined
  readonly highlighted: number
  readonly listboxId: string
  readonly openFilePicker: () => void
  readonly paletteOpened: boolean
  readonly pendingConfiguration: readonly PendingPromptConfiguration[]
  readonly requestFormSubmit: () => void
  readonly setHighlighted: (value: number) => void
  readonly setPaletteOpened: (update: boolean | ((open: boolean) => boolean)) => void
  readonly setSlashMuted: (value: boolean) => void
  readonly setText: (next: string) => void
  readonly slashCommands: readonly ComposerCommand[] | undefined
  readonly slashMuted: boolean
  readonly toggleConfiguration: (selected: PendingPromptConfiguration) => void
}): PromptPaletteView {
  const allGroups = useMemo<readonly PaletteGroup[]>(
    () =>
      acceptsAttachments ? [composerComposeGroup(openFilePicker), ...(groups ?? NO_GROUPS)] : (groups ?? NO_GROUPS),
    [acceptsAttachments, groups, openFilePicker],
  )

  const visible = useMemo(
    () =>
      allGroups.map((group) => ({
        ...group,
        rows: group.rows.map((row) => {
          const { action } = row

          return action.kind === 'configure'
            ? {
                ...row,
                checked: pendingConfiguration.some((selected) => selected.id === action.configuration.id),
              }
            : row
        }),
      })),
    [allGroups, pendingConfiguration],
  )
  /*
   * 斜杠命令面板：草稿是一行以 `/` 开头的字时出来，代替加号面板（阶段见 slash-palette.ts）。草稿一变高亮回到第一行；
   * 刚敲下 `/` 那一刻加号面板收起，免得删掉斜杠时它又冒出来。
   */
  const slashQuery =
    slashCommands === undefined || slashCommands.length === 0 || slashStateOf(draftText) === null ? null : draftText
  const [slashSeen, setSlashSeen] = useState<string | null>(null)
  if (slashSeen !== slashQuery) {
    setSlashSeen(slashQuery)
    setHighlighted(0)
    /* 进入斜杠样子的那一刻：之前的「压住」作废，加号面板让位 */
    if (slashSeen === null) {
      setSlashMuted(false)
      setPaletteOpened(false)
    }
  }
  const slashGroups = useMemo(
    () =>
      slashCommands === undefined || slashQuery === null ? NO_GROUPS : slashPaletteGroups(slashCommands, slashQuery),
    [slashCommands, slashQuery],
  )
  const slashOpen = !slashMuted && slashGroups.length > 0
  const shownGroups = slashOpen ? slashGroups : visible
  const rows = useMemo(() => shownGroups.flatMap((group) => group.rows), [shownGroups])
  const paletteOpen = slashOpen || (paletteOpened && rows.length > 0)
  /* 面板退场的那几十毫秒里还画着：内容要停在收起前那一份，不然斜杠面板一收，退场的那一帧会闪成加号面板 */
  const lastShown = useRef(shownGroups)
  useEffect(() => {
    if (paletteOpen) lastShown.current = shownGroups
  }, [paletteOpen, shownGroups])
  const paletteGroups = paletteOpen ? shownGroups : lastShown.current
  const active = paletteOpen ? rows[highlighted] : undefined

  const paletteAria = useMemo<PaletteAria>(
    () => ({
      listboxId,
      expanded: paletteOpen,
      activeId: active === undefined ? undefined : paletteOptionId(listboxId, active.id),
    }),
    [active, listboxId, paletteOpen],
  )

  /*
   * 选中面板的一行命令：Tab 只把草稿换成下一步（补名字、补选项），不提交；回车照那一行算好的下一步走 ——
   * 要执行的就放回整句再走表单提交，与手打 `/compact` 回车同一条路，收信人那边不必知道面板存在。
   */
  const pickSlash = useCallback(
    (action: { readonly fill: string; readonly submit: boolean; readonly tab: string }, via: PaletteVia) => {
      if (via === 'tab') {
        setText(action.tab)

        return
      }

      setText(action.fill)

      if (action.submit) {
        queueMicrotask(requestFormSubmit)
      }
    },
    [requestFormSubmit, setText],
  )

  const pickRow = useCallback(
    (row: PaletteRow, via: PaletteVia) => {
      const { action } = row

      /* 选不动的那一行（必填参数还没写）：回车什么都不做，面板留着说还差什么 */
      if (row.disabled === true && via === 'enter') {
        return
      }

      closePalette()

      if (action.kind === 'slash') {
        pickSlash(action, via)
      } else if (action.kind === 'run') {
        action.run(draftText)
      } else if (action.kind === 'configure') {
        toggleConfiguration({ ...action.configuration, label: action.label })
      } else {
        const { chip } = action

        editor.update(() => {
          $insertChip(chip)
        })
      }

      focusEditor()
    },
    [closePalette, draftText, editor, focusEditor, pickSlash, toggleConfiguration],
  )

  const muteSlash = useCallback(() => {
    setSlashMuted(true)
  }, [setSlashMuted])
  const dismissPalette = slashOpen ? muteSlash : closePalette

  useDismissOutside(paletteOpen, formRef, dismissPalette)

  /* 面板开着时这几个键归面板，捕获相先到，编辑器因此不需要知道面板存在。 */
  const onPaletteKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    paletteKeyDown(event, {
      highlighted,
      onClose: dismissPalette,
      onHighlight: setHighlighted,
      onPick: pickRow,
      open: paletteOpen,
      rows,
      stopPropagation: true,
    })
  }

  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'u') {
      event.preventDefault()
      openFilePicker()
    }
  }

  /* 点这张卡就是点这个框，除非点在别的控件上。 */
  const onFormMouseDown = (event: MouseEvent<HTMLFormElement>) => {
    if ((event.target as HTMLElement).closest('button, a, input, [role]')) {
      return
    }

    event.preventDefault()
    focusEditor()
  }

  return {
    onFormKeyDown,
    onFormMouseDown,
    onPaletteKeyDown,
    paletteAria,
    paletteGroups,
    paletteOpen,
    pickRow,
  }
}

interface PromptEditing {
  readonly addAssets: (incoming: readonly ComposerAsset[]) => void
  readonly closePalette: () => void
  readonly commitConfiguration: (
    next:
      | readonly PendingPromptConfiguration[]
      | ((current: readonly PendingPromptConfiguration[]) => readonly PendingPromptConfiguration[]),
  ) => void
  readonly contributedDraft: ContributedComposerDraft
  readonly openFilePicker: () => void
  readonly removeAttachment: (assetToken: string) => void
  readonly removeConfiguration: (id: string) => void
  readonly requestSubmit: () => void
  readonly setText: (next: string) => void
  readonly toggleConfiguration: (selected: PendingPromptConfiguration) => void
  readonly togglePalette: () => void
}

/* 正文、附件与配置的写入面：输入框的手、命令与提交都走同一组函数，壳里不再各写一份。 */
function usePromptEditing({
  commitAttachments,
  draftKey,
  editor,
  focusEditor,
  handoff,
  intake,
  kernel,
  maxFiles,
  multiple,
  ref,
  requestFormSubmit,
  rewindPalette,
  setHighlighted,
  setPaletteOpened,
  setPendingConfiguration,
  setSlashMuted,
}: {
  readonly commitAttachments: (
    next: readonly ComposerAsset[],
    configuration?: readonly PendingPromptConfiguration[],
  ) => void
  readonly draftKey: string
  readonly editor: LexicalEditor
  readonly focusEditor: () => void
  readonly handoff: RefObject<PromptHandoff>
  readonly intake: AttachmentIntake | null
  readonly kernel: UiKernel
  readonly maxFiles: number | undefined
  readonly multiple: boolean
  readonly ref: Ref<PromptInputHandle> | undefined
  readonly requestFormSubmit: () => void
  readonly rewindPalette: () => void
  readonly setHighlighted: (value: number) => void
  readonly setPaletteOpened: (update: boolean | ((open: boolean) => boolean)) => void
  readonly setPendingConfiguration: (next: readonly PendingPromptConfiguration[]) => void
  readonly setSlashMuted: (value: boolean) => void
}): PromptEditing {
  const setText = useCallback(
    (next: string) => {
      rewindPalette()
      replaceDraft(editor, next)
    },
    [editor, rewindPalette],
  )

  const insertText = useCallback(
    (incoming: string) => {
      rewindPalette()
      editor.update(() => {
        const said = $getRoot().getTextContent()

        $caret().insertText(said.trim().length === 0 ? incoming : `\n\n${incoming}`)
      })
      focusEditor()
    },
    [editor, focusEditor, rewindPalette],
  )

  const insertTextAndSubmit = useCallback(
    (incoming: string) => {
      insertText(incoming)
      queueMicrotask(requestFormSubmit)
    },
    [insertText, requestFormSubmit],
  )

  /*
   * 判据是「册子收下了哪几份」而非「新来的」：记号被退格删掉后字节仍在册子里，按「新来的」算，
   * 重挑一次就什么都不发生。合并结果在这里同步算出来、同步写进 handoff —— 既不必用 flushSync
   * 强制提交（那会跳过 View Transition 与并发渲染），也不会拿不到这一批的准确结果。
   */
  const addAssets = useCallback(
    (incoming: readonly ComposerAsset[]) => {
      /* 一条消息最多 10 张图片：这一批加上草稿里已有的会超，就整批拒绝，一张都不收。 */
      const heldTokens = new Set(handoff.current.attachments.map((asset) => asset.assetToken))
      const heldImages = handoff.current.attachments.filter((asset) => asset.kind === 'image').length
      const newImages = incoming.filter((asset) => asset.kind === 'image' && !heldTokens.has(asset.assetToken)).length

      if (heldImages + newImages > MAX_IMAGES_PER_SEND) {
        kernel.kernelServices.banners.show({
          severity: 'warning',
          title: `一条消息最多发送 ${MAX_IMAGES_PER_SEND} 张图片，本次已拒绝`,
        })
        return
      }

      const next = mergeAssets(handoff.current.attachments, incoming, multiple, maxFiles)
      commitAttachments(next)

      const accepted = incoming.filter((asset) => next.some((keep) => keep.assetToken === asset.assetToken))
      const chips = accepted.filter(isInlineAttachment).map(inlineChipOf)

      if (chips.length > 0) {
        editor.update(() => {
          for (const chip of chips) {
            $insertChip(chip)
          }
        })
      }
    },
    [commitAttachments, editor, handoff, kernel, maxFiles, multiple],
  )

  const attach = useCallback(
    (incoming: readonly ComposerAsset[], options: { readonly text?: string; readonly submit?: boolean } = {}) => {
      addAssets(incoming)

      const text = options.text?.trim() ?? ''
      if (text === '') {
        focusEditor()
      } else {
        insertText(text)
      }

      if (options.submit === true) {
        requestFormSubmit()
      }
    },
    [addAssets, focusEditor, insertText, requestFormSubmit],
  )

  /* 先换正文再并附件：文件记号是插进正文里的，反过来做，换正文那一下会把刚插的记号一起冲掉。 */
  const restore = useCallback(
    (text: string, restored: readonly DraftAttachment[]) => {
      setText(text)
      if (restored.length > 0) {
        addAssets(restored.map(composerAssetOf))
      }
      focusEditor()
    },
    [addAssets, focusEditor, setText],
  )

  useImperativeHandle(ref, () => ({ setText, insertText, insertTextAndSubmit, attach, focus: focusEditor, restore }), [
    attach,
    focusEditor,
    insertText,
    insertTextAndSubmit,
    restore,
    setText,
  ])

  const removeAttachment = useCallback(
    (assetToken: string) => {
      /* **释放字节必须在 updater 之外做**：`setAttachments` 的函数是纯更新器，StrictMode 下 React 会故意调用两次，
         第二次释放一份已放掉的资产，日志里留下「暂存附件未能释放」—— 实测字节其实释放成功了，是假警报。
         判据读 `handoff`：闭包里的 `attachments` 可能是旧的，用旧列表实测漏过字节。 */
      const going = handoff.current.attachments.find((attachment) => attachment.assetToken === assetToken)

      /* 移掉一张卡片就是放掉那一份字节：注册表的预算是全进程共用的。 */
      if (going !== undefined) {
        intake?.discard(going)
      }

      commitAttachments(handoff.current.attachments.filter((attachment) => attachment.assetToken !== assetToken))
    },
    [commitAttachments, handoff, intake],
  )

  /* 加号走系统文件对话框：它交回路径，而路径正是原生入库要的东西。 */
  const openFilePicker = useCallback(() => {
    if (intake === null) {
      return
    }

    void intake.pick(multiple).then(addAssets, () => {
      /* 取消，或这一批一个都收不下：原因归转录，输入框只是没多出一张卡片。 */
    })
  }, [addAssets, intake, multiple])

  /*
   * 配置列表同样以 handoff 为同步事实：选完配置立刻回车时，提交那一拍可能还没重渲染，
   * 只写 State 会让这一份配置漏在载荷之外。
   */
  const commitConfiguration = useCallback(
    (
      next:
        | readonly PendingPromptConfiguration[]
        | ((current: readonly PendingPromptConfiguration[]) => readonly PendingPromptConfiguration[]),
    ) => {
      const resolved = typeof next === 'function' ? next(handoff.current.configuration) : next
      handoff.current = { attachments: handoff.current.attachments, configuration: resolved }
      setPendingConfiguration(resolved)
    },
    [handoff, setPendingConfiguration],
  )

  const removeConfiguration = useCallback(
    (id: string) => {
      commitConfiguration((current) => current.filter((selected) => selected.id !== id))
    },
    [commitConfiguration],
  )

  const toggleConfiguration = useCallback(
    (selected: PendingPromptConfiguration) => {
      commitConfiguration((current) =>
        current.some((candidate) => candidate.id === selected.id)
          ? current.filter((candidate) => candidate.id !== selected.id)
          : [...current.filter((candidate) => candidate.id !== selected.id), selected],
      )
    },
    [commitConfiguration],
  )

  /* 点加号就是要加号面板：斜杠面板开着也让位。 */
  const togglePalette = useCallback(() => {
    setHighlighted(0)
    setSlashMuted(true)
    setPaletteOpened((open) => !open)
  }, [setHighlighted, setPaletteOpened, setSlashMuted])

  const closePalette = useCallback(() => {
    setPaletteOpened(false)
  }, [setPaletteOpened])

  const requestSubmit = useCallback(() => {
    requestFormSubmit()
  }, [requestFormSubmit])

  /* 就是壳里这一份正在编辑的草稿：加附件、写正文、提交都落在与手打一句话同一条路上。 */
  const contributedDraft = useMemo<ContributedComposerDraft>(
    () => ({
      threadId: draftThreadIdOf(draftKey),
      addAttachments: (items: readonly DraftAttachment[]) => {
        addAssets(items.map(composerAssetOf))
      },
      insertText,
      submit: requestFormSubmit,
    }),
    [addAssets, draftKey, insertText, requestFormSubmit],
  )

  /*
   * 挂在屏幕上的那一格就登记：别处（右坞的辅助对话、ConversationUiToken.composerOf / activeComposer）
   * 往「这条对话的输入框」里插字时找到的是这一格。入口页没有对话号，用 NEW_THREAD_KEY 这一格登记 ——
   * 它同样是屏幕上的正文，不能退回只有文本的草稿模型。
   */
  const liveComposers = useContext(LiveComposersContext)
  useEffect(() => {
    if (liveComposers === null) return
    const liveKey = draftKey === '' || draftKey === ENTRY_DRAFT_KEY ? NEW_THREAD_KEY : draftKey
    return liveComposers.register(liveKey, contributedDraft)
  }, [contributedDraft, draftKey, liveComposers])

  return {
    addAssets,
    closePalette,
    commitConfiguration,
    contributedDraft,
    openFilePicker,
    removeAttachment,
    removeConfiguration,
    requestSubmit,
    setText,
    toggleConfiguration,
    togglePalette,
  }
}

/* 贡献者的粘贴/拖放：PASTE_COMMAND 上先认领再异步执行，认领失败按默认贴回去。 */
function usePromptPaste({
  contributedDraft,
  editor,
  inputHandlers,
}: {
  readonly contributedDraft: ContributedComposerDraft
  readonly editor: LexicalEditor
  readonly inputHandlers: readonly { readonly item: ComposerInputHandler }[]
}): {
  readonly handleContributedPaste: (event: ClipboardEvent<HTMLFormElement>) => Promise<boolean>
  readonly handleContributedDrop: (event: DragEvent<HTMLFormElement>) => Promise<boolean>
} {
  /*
   * 粘贴的「认领」必须发生在 Lexical 把文字插进 DOM 之前：它在自己的 paste 监听里无条件插入，
   * React 的 onPaste 到时已经晚了。所以挂在 PASTE_COMMAND 上 —— 认领了就 preventDefault 并返回 true，
   * 默认插入整条不发生；异步那半段交给贡献者（例如超长文字收成一份文件）。
   */
  const pasteHandlers = useRef(inputHandlers)
  const pasteDraft = useRef(contributedDraft)
  useEffect(() => {
    pasteHandlers.current = inputHandlers
    pasteDraft.current = contributedDraft
  })

  useEffect(
    () =>
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          /* React 的 ClipboardEvent 与 DOM 的同名不同型，贡献者收的是原生那一个。 */
          const native = event as unknown as globalThis.ClipboardEvent
          const claimed = pasteHandlers.current.filter(
            ({ item }) => item.onPaste !== undefined && item.claims?.(native) === true,
          )

          if (claimed.length === 0) {
            return false
          }

          const pasteDefault = (): void => {
            /* 认领了却没接住：照默认贴回去，不能吞掉用户这一次粘贴。 */
            const text = native.clipboardData?.getData('text/plain') ?? ''

            if (text.length > 0) {
              editor.update(() => {
                $caret().insertText(text)
              })
            }
          }

          native.preventDefault()
          void (async () => {
            for (const { item } of claimed) {
              if (await item.onPaste?.(native, pasteDraft.current)) {
                return
              }
            }
            pasteDefault()
          })().catch(pasteDefault)

          return true
        },
        COMMAND_PRIORITY_HIGH,
      ),
    [editor],
  )

  const handleContributedPaste = async (event: ClipboardEvent<HTMLFormElement>): Promise<boolean> => {
    for (const { item } of inputHandlers) {
      if (item.onPaste === undefined) {
        continue
      }
      if (await item.onPaste(event.nativeEvent, contributedDraft)) {
        return true
      }
    }
    return false
  }

  const handleContributedDrop = async (event: DragEvent<HTMLFormElement>): Promise<boolean> => {
    for (const { item } of inputHandlers) {
      if (item.onDrop === undefined) {
        continue
      }
      if (await item.onDrop(event.nativeEvent, contributedDraft)) {
        return true
      }
    }
    return false
  }

  return { handleContributedDrop, handleContributedPaste }
}

interface PromptHandoff {
  readonly attachments: readonly ComposerAsset[]
  readonly configuration: readonly PendingPromptConfiguration[]
}

/* 提交这一拍：闸门、载荷、交给收信人、失败回滚与落盘清理都在这里；壳里只留一个 onSubmit。 */
function usePromptSubmit({
  blocked,
  blockedNotice,
  carriedConfiguration,
  commitAttachments,
  commitConfiguration,
  discardDraft,
  editor,
  handoff,
  intake,
  queued,
  rewindPalette,
  setText,
  submit,
}: {
  readonly blocked: RefObject<boolean>
  readonly blockedNotice: RefObject<(() => void) | undefined>
  readonly carriedConfiguration: readonly PromptConfiguration[]
  readonly commitAttachments: (
    next: readonly ComposerAsset[],
    configuration?: readonly PendingPromptConfiguration[],
  ) => void
  readonly commitConfiguration: (
    next:
      | readonly PendingPromptConfiguration[]
      | ((current: readonly PendingPromptConfiguration[]) => readonly PendingPromptConfiguration[]),
  ) => void
  readonly discardDraft: () => void
  readonly editor: LexicalEditor
  readonly handoff: RefObject<PromptHandoff>
  readonly intake: AttachmentIntake | null
  readonly queued: RefObject<boolean>
  readonly rewindPalette: () => void
  readonly setText: (text: string) => void
  readonly submit: RefObject<((message: PromptInputMessage) => void) | undefined>
}): (event: FormEvent<HTMLFormElement>) => void {
  return (event) => {
    event.preventDefault()

    /* 字段没有收信人、或这一刻不许发（还没选项目）：草稿不许被消费掉。 */
    if (submit.current === undefined) {
      return
    }

    if (blocked.current) {
      blockedNotice.current?.()
      return
    }

    const projection = editor.getEditorState().read(readDraftProjection)
    const said = projection.text.trim()
    /*
     * 闸门与载荷都读 handoff 这份同步事实，而不是本次渲染闭包里的 State：
     * 同一拍里先 addAssets / 换配置、紧接着提交时，React 可能还没重渲染 —— 读 State 会漏掉刚收下的附件。
     */
    const attached = handoff.current.attachments
    const selectedConfiguration = handoff.current.configuration

    /* 内联的几份以正文记号为准：记号已删的就地放掉不随行；留在册子里的（图片）照旧全发。 */
    const tokens = inlineTokens(projection)
    const assets = [
      ...attached.filter((attachment) => !isInlineAttachment(attachment)),
      ...attached.filter((attachment) => isInlineAttachment(attachment) && tokens.has(attachment.assetToken)),
    ]

    if (
      !canSubmitDraft({
        hasText: said.length > 0,
        hasFiles: assets.length > 0,
        requiresText: selectedConfiguration.length > 0,
      })
    ) {
      return
    }

    /* 记号被删掉的那几份先**退出正文**：屏幕上不再挂着它，字节留到这一句真的交出去之后再放。 */
    const detached = attached.filter(
      (attachment) => isInlineAttachment(attachment) && !tokens.has(attachment.assetToken),
    )

    const message: PromptInputMessage = {
      text: said,
      assets,
      skills: projection.skills,
      configuration: [...carriedConfiguration, ...selectedConfiguration.map(({ id, value }) => ({ id, value }))],
      ...(queued.current ? { queued: true } : {}),
    }
    queued.current = false

    /* 顺序不能反：`submit.current` 要是抛了，那几份被摘下来的附件必须还在册子里，用户才能原样重发
       —— 失败横幅只给「取回文字」，附件救不回来。 */
    const handedOver = ((): boolean => {
      try {
        submit.current?.(message)

        return true
      } catch (cause) {
        /* 留在册子里等下一次：正文与附件一起还给用户。 */
        commitAttachments([...handoff.current.attachments, ...detached])
        setText(said)

        throw cause
      }
    })()

    if (!handedOver) {
      return
    }

    /* 交出去了：正文、草稿与附件一起让位（不 discard —— 那些字节已随准入交给这条对话）。 */
    clearDraft(editor)
    commitAttachments(NO_ATTACHMENTS, [])
    discardDraft()
    commitConfiguration([])
    rewindPalette()

    if (intake !== null) {
      for (const attachment of detached) {
        intake.discard(attachment)
      }
    }
  }
}

export function PromptInputBody({ className, ...props }: ComponentProps<'div'>) {
  return <div className={className} data-slot="prompt-input-body" {...props} />
}

/**
 * 正文那一面。contenteditable 归 Lexical：选区、组词、粘贴规范化都在内核，这里只声明壳与占位字。
 * 撤销栈不在这里挂 —— 它由 `PromptInput` 根上的 `HistoryPlugin` 提供（见那里的说明）。
 */
export function PromptInputEditor({
  ariaLabel = '消息',
  placeholder,
}: {
  readonly ariaLabel?: string | undefined
  readonly placeholder: string
}) {
  const palette = usePromptInputPalette()

  return (
    <div className="assistant-prompt-editor">
      <PlainTextPlugin
        contentEditable={
          <ContentEditable
            aria-activedescendant={palette?.activeId}
            aria-autocomplete="list"
            aria-controls={palette?.listboxId}
            aria-expanded={palette?.expanded}
            aria-label={ariaLabel}
            className="assistant-prompt-editor__input"
            data-slot="prompt-input-editor"
            id="prompt-message"
            role={palette === null ? undefined : 'combobox'}
          />
        }
        ErrorBoundary={LexicalErrorBoundary}
        placeholder={<div className="assistant-prompt-editor__placeholder">{placeholder}</div>}
      />
    </div>
  )
}

export function PromptInputToolbar({ className, ...props }: ComponentProps<'div'>) {
  return <div className={className} data-slot="prompt-input-toolbar" {...props} />
}

export function PromptInputTools({ className, ...props }: ComponentProps<'div'>) {
  return <div className={className} data-slot="prompt-input-tools" {...props} />
}

type SubmitButtonView = {
  readonly icon: ComponentType<{ readonly 'aria-hidden'?: boolean }>
  readonly label: string
  readonly disabled: boolean
  readonly onClick: (() => void) | undefined
  readonly type: 'button' | 'submit'
}

/* 发送键的四个状态（停止 / 继续 / 发送 / 停止中）只在这一处判定，按钮本身不再分叉。 */
function submitViewOf(
  status: ChatStatus,
  drafted: boolean,
  blocked: boolean,
  disabled: boolean | undefined,
  onCancel: (() => void) | undefined,
  onContinue: (() => void) | undefined,
): SubmitButtonView {
  const cancelling = status === 'cancelling'
  const running = status === 'submitted' || status === 'streaming' || status === 'queued'
  const canCancel = running && !drafted
  const canContinue = status === 'interrupted' && !drafted && onContinue !== undefined

  return {
    disabled: cancelling || disabled === true || blocked || (!canCancel && !canContinue && !drafted),
    icon: canCancel || cancelling ? StopIcon : canContinue ? ResumeIcon : SubmitIcon,
    label: cancelling ? '正在停止' : canCancel ? '停止生成' : canContinue ? '发送“继续”' : '发送',
    onClick: canCancel ? onCancel : canContinue ? onContinue : undefined,
    type: canCancel || canContinue ? 'button' : 'submit',
  }
}

export function PromptInputSubmit({
  className,
  disabled,
  onCancel,
  onContinue,
  status = 'ready',
  ...props
}: Omit<ComponentProps<'button'>, 'onClick'> & {
  readonly status?: ChatStatus
  readonly onCancel?: (() => void) | undefined
  readonly onContinue?: (() => void) | undefined
}) {
  const draft = usePromptInputDraft()
  const blocked = useContext(SubmitBlockedContext)
  const view = submitViewOf(status, canSubmitDraft(draft), blocked, disabled, onCancel, onContinue)
  const Icon = view.icon

  return (
    <button
      {...props}
      aria-label={view.label}
      className={className}
      data-slot="prompt-input-submit"
      data-status={status}
      disabled={view.disabled}
      onClick={view.onClick}
      type={view.type}
    >
      <Icon aria-hidden />
    </button>
  )
}
