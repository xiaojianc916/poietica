import { AppDialog, Icon, Pressable, Switch as SettingSwitch, Slider, TextField } from '@poietica/design-system'
import {
  colorScheme,
  effect,
  type JSX,
  Scroll,
  signal,
  Text,
  token,
  View,
  type ViewRef,
  WebView,
  type WebViewRef,
} from 'nsh'
import { Toggle, Toolbar } from 'nsh/base'
import { windowState } from 'nsh/desktop'
import { INTELLIGENT_UI_WIDE_WIDTH, type IntelligentUiState, intelligentUiLibraryUrls } from '../contract'
import { shellHtml } from '../contract/shell'
import { vendorText } from '../contract/vendor.generated'
import { librariesUsedBy } from '../contract/vendor-utils'
import {
  type FrameMessage,
  failureOf,
  outputHtmlOf,
  parseFrameMessage,
  type TweakControl,
  type TweakGroup,
  type TweakValue,
  type ViewArgs,
  viewArgsOf,
  viewDraftOf,
  viewTitleOf,
} from './bridge'
import type { CaptureRect } from './capture'
import type { StandaloneInput } from './export'
import { createRecentCache, HEIGHT_CACHE_LIMIT } from './height-cache'
import {
  canUseTools,
  type FrameActions,
  type FrameAsk,
  type FrameSession,
  openFrameSession,
  performAsk,
} from './session'
import { themeNow, tokensCss } from './token-css'

export interface IntelligentUiRowView {
  readonly key: string
  readonly toolCallId: string
  readonly name: string
  readonly state: 'running' | 'done' | 'error'
  readonly input?: unknown
  readonly output?: unknown
  readonly error?: string
  readonly inputPending?: boolean
}

export interface CardBanner {
  readonly severity: 'success' | 'info'
  readonly title: string
  readonly detail?: string
  readonly action?: { readonly label: string; readonly run: () => void }
}

export interface IntelligentUiDeps {
  readonly send: (threadId: string, text: string) => void
  readonly draft: (threadId: string, text: string) => void
  readonly openExternal: (url: string) => void
  readonly loadState: (threadId: string, callId: string) => Promise<IntelligentUiState | null>
  readonly saveState: (threadId: string, callId: string, title: string, state: IntelligentUiState) => Promise<void>
  readonly exportHtml: (input: StandaloneInput) => Promise<string | null>
  readonly copyImage: (rect: CaptureRect) => Promise<void>
  readonly showInFolder: (path: string) => void
  readonly banner: (banner: CardBanner) => void
  readonly bannerError: (cause: unknown, title: string) => void
}

export interface IntelligentUiCardProps {
  readonly row: () => IntelligentUiRowView
  readonly threadId: string
  readonly deps: IntelligentUiDeps
}

const ASK_PREVIEW_MAX = 120
const EMPTY_STATE: IntelligentUiState = { model: null, view: null, tweaks: null }
const heights = createRecentCache<number>(HEIGHT_CACHE_LIMIT)
const states = createRecentCache<IntelligentUiState>(HEIGHT_CACHE_LIMIT)

function previewText(text: string): string {
  return text.length > ASK_PREVIEW_MAX ? `${text.slice(0, ASK_PREVIEW_MAX)}…` : text
}

function sizeOf(html: string): string {
  return `${(html.length / 1024).toFixed(1)} KB`
}

function vendorTextsFor(html: string): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const library of librariesUsedBy(html, intelligentUiLibraryUrls)) {
    const text = vendorText(library.asset)
    if (text !== null) out[library.asset] = text
  }
  return out
}

function ShellIconButton(props: {
  readonly label: string
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly pressed?: boolean
  readonly onPress: () => void
  readonly testID?: string
}): JSX.Element {
  return (
    <Pressable
      testID={props.testID}
      focusable
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.pressed === true }}
      onPress={props.onPress}
      style={{
        width: 28,
        height: 28,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: props.pressed === true ? token('cp-hover') : 'transparent',
      }}
      hoverStyle={{ backgroundColor: token('cp-hover') }}
    >
      <Icon name={props.icon} color={props.pressed === true ? token('cp-ink') : token('cp-timeline-quiet-text')} />
    </Pressable>
  )
}

function ShellToggle(props: {
  readonly label: string
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly pressed: boolean
  readonly onChange: () => void
  readonly testID?: string
}): JSX.Element {
  return (
    <Toggle
      testID={props.testID}
      pressed={props.pressed}
      accessibilityLabel={props.label}
      onChange={() => props.onChange()}
      style={{
        width: 28,
        height: 28,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: props.pressed ? token('cp-hover') : 'transparent',
      }}
      hoverStyle={{ backgroundColor: token('cp-hover') }}
    >
      <Icon name={props.icon} color={props.pressed ? token('cp-ink') : token('cp-timeline-quiet-text')} />
    </Toggle>
  )
}

function PendingLine(props: {
  readonly title: () => string
  readonly html: () => string
  readonly streaming: () => boolean
}) {
  const empty = () => props.html().trim() === ''
  return (
    <Text style={{ fontSize: 13, lineHeight: 20, color: token('cp-timeline-quiet-text') }}>
      {props.streaming() ? '正在生成' : '正在准备'}界面「{props.title()}」{empty() ? '' : ` · ${sizeOf(props.html())}`}
    </Text>
  )
}

function ViewFailure(props: { readonly message: string; readonly title: string }) {
  return (
    <View testID="intelligent-ui-failure" style={{ marginVertical: 4, paddingVertical: 6 }}>
      <Text style={{ fontSize: 13, lineHeight: 20, color: token('cp-timeline-quiet-text') }}>
        界面「{props.title}」没能显示：{props.message}
      </Text>
    </View>
  )
}

function FrameError(props: { readonly error: string; readonly onFix: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('destructive') }}>界面出错：{props.error}</Text>
      <Pressable focusable onPress={props.onFix} style={{ paddingVertical: 2 }}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-timeline-link-ink') }}>让 agent 修复</Text>
      </Pressable>
    </View>
  )
}

function AskBar(props: {
  readonly ask: FrameAsk
  readonly onAct: (ask: FrameAsk) => void
  readonly onDone: () => void
}) {
  const said = () => (props.ask.kind === 'open' ? props.ask.url : previewText(props.ask.text))
  const lead = () =>
    props.ask.kind === 'send' ? '界面想替你发送' : props.ask.kind === 'draft' ? '界面想放进输入框' : '界面想打开链接'
  return (
    <View
      role="alert"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 4,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-timeline-output-surface'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-ink') }}>
        {lead()}：{props.ask.kind === 'open' ? said() : `「${said()}」`}
      </Text>
      {props.ask.kind === 'draft' ? null : (
        <Pressable focusable onPress={() => props.onAct(props.ask)}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-timeline-link-ink') }}>
            {props.ask.kind === 'open' ? '打开' : '发送'}
          </Text>
        </Pressable>
      )}
      {props.ask.kind === 'open' ? null : (
        <Pressable
          focusable
          onPress={() => props.onAct({ kind: 'draft', text: props.ask.kind === 'open' ? '' : props.ask.text })}
        >
          <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-timeline-link-ink') }}>放进输入框</Text>
        </Pressable>
      )}
      <Pressable focusable onPress={props.onDone}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-timeline-quiet-text') }}>忽略</Text>
      </Pressable>
    </View>
  )
}

function RangeTweak(props: {
  readonly control: Extract<TweakControl, { type: 'range' }>
  readonly value: () => TweakValue
  readonly label: string
  readonly onChange: (value: TweakValue) => void
}) {
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 80 }}>
      <Slider
        style={{ flex: 1, height: 24 }}
        min={props.control.min}
        max={props.control.max}
        step={props.control.step}
        value={Number(props.value())}
        accessibilityLabel={props.label}
        onChange={props.onChange}
      />
      <Text style={{ minWidth: 38, fontSize: 12, lineHeight: 16, color: token('cp-ink') }}>
        {String(props.value())}
        {props.control.unit}
      </Text>
    </View>
  )
}

function ColorTweak(props: {
  readonly value: () => TweakValue
  readonly label: string
  readonly onChange: (value: TweakValue) => void
}) {
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <TextField
        variant="bare"
        value={String(props.value())}
        accessibilityLabel={props.label}
        style={{
          width: 96,
          height: 26,
          borderWidth: 1,
          borderColor: token('cp-edge'),
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
          paddingHorizontal: 8,
          fontSize: 12,
          color: token('cp-ink'),
          backgroundColor: token('cp-timeline-output-surface'),
        }}
        onChange={props.onChange}
      />
      <View
        style={{
          width: 24,
          height: 18,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: token('cp-edge'),
          backgroundColor: String(props.value()),
        }}
      />
    </View>
  )
}

function SelectOptionPill(props: {
  readonly label: () => string
  readonly selected: () => boolean
  readonly onPress: () => void
}) {
  return (
    <Pressable
      focusable
      accessibilityLabel={props.label()}
      onPress={props.onPress}
      style={{
        minHeight: 24,
        paddingHorizontal: 8,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: props.selected() ? token('cp-accent') : token('cp-edge'),
        backgroundColor: props.selected() ? token('cp-accent') : 'transparent',
      }}
      hoverStyle={{ backgroundColor: props.selected() ? token('cp-accent') : token('cp-hover') }}
    >
      <Text
        style={{
          fontSize: 12,
          lineHeight: 16,
          color: props.selected() ? token('cp-accent-foreground') : token('cp-ink'),
        }}
      >
        {props.label()}
      </Text>
    </Pressable>
  )
}

function TweakField(props: {
  readonly control: TweakControl
  readonly value: () => TweakValue
  readonly onChange: (value: TweakValue) => void
}) {
  const label = (): string => props.control.label
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 28, minWidth: 0 }}>
      <Text style={{ width: 96, fontSize: 12, lineHeight: 16, color: token('cp-timeline-quiet-text') }}>{label()}</Text>
      <If when={props.control.type === 'range'}>
        <RangeTweak
          control={props.control as Extract<TweakControl, { type: 'range' }>}
          value={props.value}
          label={label()}
          onChange={props.onChange}
        />
      </If>
      <If when={props.control.type === 'color'}>
        <ColorTweak value={props.value} label={label()} onChange={props.onChange} />
      </If>
      <If when={props.control.type === 'toggle'}>
        <SettingSwitch
          size="sm"
          value={props.value() === true}
          accessibilityLabel={label()}
          onChange={(next) => props.onChange(next)}
        />
      </If>
      <If when={props.control.type === 'select'}>
        <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          <Each of={props.control.type === 'select' ? props.control.options : []} key={(option) => option.value}>
            {(option) => (
              <SelectOptionPill
                label={() => option().label}
                selected={() => String(props.value()) === option().value}
                onPress={() => props.onChange(option().value)}
              />
            )}
          </Each>
        </View>
      </If>
    </View>
  )
}

function TweakGroupView(props: {
  readonly group: () => TweakGroup
  readonly onChange: (id: number, values: Readonly<Record<string, TweakValue>>) => void
}) {
  const changed = (): boolean =>
    props.group().controls.some((control) => props.group().values[control.key] !== control.value)
  return (
    <View
      style={{
        flexBasis: 288,
        flexGrow: 1,
        minWidth: 0,
        gap: 6,
        paddingVertical: 4,
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '600', color: token('cp-ink') }}>
        {props.group().label}
      </Text>
      <Each of={props.group().controls} key={(control) => control.key}>
        {(control) => (
          <TweakField
            control={control()}
            value={() => props.group().values[control().key] ?? control().value}
            onChange={(value) => props.onChange(props.group().id, { [control().key]: value })}
          />
        )}
      </Each>
      <Pressable
        focusable={changed()}
        disabled={!changed()}
        accessibilityLabel="重置"
        onPress={() => {
          if (!changed()) return
          const defaults: Record<string, TweakValue> = {}
          for (const control of props.group().controls) defaults[control.key] = control.value
          props.onChange(props.group().id, defaults)
        }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingVertical: 2 }}
      >
        <Icon name="RotateCcw" size={12} color={changed() ? token('cp-timeline-link-ink') : token('cp-ink-subtle')} />
        <Text
          style={{
            fontSize: 12,
            lineHeight: 16,
            color: changed() ? token('cp-timeline-link-ink') : token('cp-ink-subtle'),
          }}
        >
          重置
        </Text>
      </Pressable>
    </View>
  )
}

function TweakPanel(props: {
  readonly groups: () => readonly TweakGroup[]
  readonly onChange: (id: number, values: Readonly<Record<string, TweakValue>>) => void
}) {
  return (
    <View
      accessibilityLabel="调整"
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderWidth: 1,
        borderColor: token('cp-edge'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-timeline-output-surface'),
      }}
    >
      <Each of={props.groups()} key={(group) => group.id}>
        {(group) => <TweakGroupView group={group} onChange={props.onChange} />}
      </Each>
      <Text style={{ flexBasis: '100%', fontSize: 12, lineHeight: 16, color: token('cp-timeline-quiet-text') }}>
        调过的值会在你下一句话时一并告诉 agent。
      </Text>
    </View>
  )
}

function viewOfRow(row: IntelligentUiRowView): ViewArgs | null {
  if (row.state === 'done') {
    const resolved = outputHtmlOf(row.output)
    if (resolved !== null) return { ...viewDraftOf(row.input), html: resolved }
    return viewArgsOf(row.input)
  }
  return viewDraftOf(row.input)
}

function frameScale(wide: boolean, width: number): number {
  return wide && width > 0 ? Math.min(1, width / INTELLIGENT_UI_WIDE_WIDTH) : 1
}

function parseShellMessage(raw: string, token: string): FrameMessage | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const bag = parsed as Record<string, unknown>
  if (bag.token !== token || typeof bag.message !== 'object' || bag.message === null) return null
  return parseFrameMessage(bag.message)
}

function waitFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

async function painted(): Promise<void> {
  await waitFrame()
  await waitFrame()
}

function FrameViewport(props: {
  readonly shell: string
  readonly bindRef: (ref: WebViewRef | null) => void
  readonly bindViewport: (ref: ViewRef | null) => void
  readonly wide: () => boolean
  readonly height: () => number
  readonly scale: () => number
  readonly ready: () => boolean
  readonly onWidth: (width: number) => void
  readonly onLoad: () => void
  readonly onError: (message: string) => void
  readonly onMessage: (data: string) => void
}) {
  return (
    <View
      ref={(node) => props.bindViewport(node ?? null)}
      onLayout={(event) => props.onWidth(event.bounds.size.width)}
      style={{
        position: 'relative',
        overflow: 'hidden',
        height: props.wide() ? props.height() * props.scale() : props.height(),
      }}
    >
      <WebView
        ref={(ref) => props.bindRef(ref)}
        html={props.shell}
        allowNavigation={[]}
        zoomable={false}
        style={{
          width: props.wide() ? INTELLIGENT_UI_WIDE_WIDTH : '100%',
          height: props.height(),
          opacity: props.ready() ? 1 : 0,
          ...(props.wide() && props.scale() < 1
            ? { transform: `scale(${props.scale()})`, transformOrigin: 'top left' }
            : {}),
        }}
        onLoad={props.onLoad}
        onError={(event) => props.onError(event.message)}
        onMessage={(event) => props.onMessage(event.data)}
      />
    </View>
  )
}

function FrameTools(props: {
  readonly hovered: () => boolean
  readonly tweaking: () => boolean
  readonly groupCount: () => number
  readonly capturing: () => boolean
  readonly placement?: 'row' | 'header'
  readonly onToggleTweak: () => void
  readonly onCopy: () => void
  readonly onExport: () => void
  readonly onExpand?: () => void
}) {
  const lit = (): boolean => props.placement === 'header' || props.hovered() || props.tweaking()
  return (
    <Toolbar
      testID="intelligent-ui-tools"
      accessibilityLabel="界面工具"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: props.placement === 'header' ? 4 : 2,
        opacity: lit() ? 1 : 0,
        pointerEvents: props.capturing() ? 'none' : lit() ? 'auto' : 'none',
      }}
    >
      <If when={props.groupCount() > 0}>
        <ShellToggle
          testID="intelligent-ui-tweak"
          label="调整"
          icon="SlidersHorizontal"
          pressed={props.tweaking()}
          onChange={props.onToggleTweak}
        />
      </If>
      <ShellIconButton testID="intelligent-ui-copy" label="复制为图片" icon="Image" onPress={props.onCopy} />
      <ShellIconButton testID="intelligent-ui-export" label="导出 HTML" icon="Download" onPress={props.onExport} />
      <If when={props.onExpand !== undefined}>
        <ShellIconButton
          testID="intelligent-ui-expand"
          label="展开"
          icon="Maximize2"
          onPress={() => props.onExpand?.()}
        />
      </If>
    </Toolbar>
  )
}

function InlineFrameBar(props: {
  readonly live: () => boolean
  readonly title: () => string
  readonly html: () => string
  readonly streaming: () => boolean
  readonly toolsVisible: () => boolean
  readonly hovered: () => boolean
  readonly tweaking: () => boolean
  readonly capturing: () => boolean
  readonly groupCount: () => number
  readonly onToggleTweak: () => void
  readonly onCopy: () => void
  readonly onExport: () => void
  readonly onExpand?: () => void
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 28, marginTop: 4 }}>
      <If when={!props.live()}>
        <PendingLine title={props.title} html={props.html} streaming={props.streaming} />
      </If>
      <View style={{ flex: 1 }} />
      <If when={props.toolsVisible()}>
        <FrameTools
          hovered={props.hovered}
          tweaking={props.tweaking}
          groupCount={props.groupCount}
          capturing={props.capturing}
          onToggleTweak={props.onToggleTweak}
          onCopy={props.onCopy}
          onExport={props.onExport}
          {...(props.onExpand === undefined ? {} : { onExpand: props.onExpand })}
        />
      </If>
    </View>
  )
}

function ExpandedPlaceholder(props: {
  readonly titles: () => string
  readonly minHeight: () => number
  readonly onCollapse: () => void
}) {
  return (
    <View
      testID="intelligent-ui-placeholder"
      style={{
        minHeight: props.minHeight(),
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: token('cp-edge'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        padding: 12,
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-timeline-quiet-text') }}>
        界面「{props.titles()}」已展开
      </Text>
      <Pressable focusable onPress={props.onCollapse}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-timeline-link-ink') }}>收起</Text>
      </Pressable>
    </View>
  )
}

function ExpandedDialog(props: {
  readonly expanded: () => boolean
  readonly setExpanded: (open: boolean) => void
  readonly titles: () => string
  readonly inner: () => JSX.Element
  readonly tools: () => JSX.Element | null
}) {
  return (
    <AppDialog
      testID="intelligent-ui-dialog"
      open={props.expanded()}
      onOpenChange={(event) => props.setExpanded(event.open)}
      headerTitle={props.titles()}
      headerExtra={props.tools}
      style={{ width: '92%', maxWidth: 1000, maxHeight: '88%', backgroundColor: token('cp-ground') }}
    >
      <Scroll style={{ flexGrow: 1, minHeight: 0 }}>
        <If when={props.expanded()}>{props.inner()}</If>
      </Scroll>
    </AppDialog>
  )
}

interface HtmlFrameProps {
  readonly row: () => IntelligentUiRowView
  readonly threadId: string
  readonly deps: IntelligentUiDeps
  readonly stateKey: string
  readonly mode: 'inline' | 'expanded'
  readonly onExpand?: () => void
  readonly onTools?: (tools: JSX.Element | null) => void
  readonly onEscape?: () => void
}

async function measuredCaptureRect(ref: ViewRef): Promise<CaptureRect | null> {
  const measured = await ref.measure()
  if (measured === null) return null
  const rect = {
    x: measured.pagePosition.x,
    y: measured.pagePosition.y,
    width: measured.bounds.size.width,
    height: measured.bounds.size.height,
  }
  return rect.width < 1 || rect.height < 1 ? null : rect
}

function captureClipped(rect: CaptureRect): boolean {
  const content = windowState()?.contentBounds.size
  return (
    content !== undefined &&
    (rect.x < 0 || rect.y < 0 || rect.x + rect.width > content.width || rect.y + rect.height > content.height)
  )
}

function HtmlFrame(props: HtmlFrameProps) {
  const initialRow = props.row()
  const initialView = viewOfRow(initialRow) ?? viewDraftOf(initialRow.input)
  const callId = initialRow.toolCallId
  const stateKey = props.stateKey
  const token = crypto.randomUUID()
  const shell = shellHtml(token)

  const height = signal<number | null>(heights.get(stateKey) ?? null)
  const ready = signal(false)
  const rendered = signal(false)
  const error = signal<string | null>(null)
  const ask = signal<FrameAsk | null>(null)
  const groups = signal<readonly TweakGroup[]>([])
  const tweaking = signal(false)
  const capturing = signal(false)
  const hovered = signal(false)
  const stageWidth = signal(0)
  const webview = signal<WebViewRef | null>(null)
  const viewportRef = signal<ViewRef | null>(null)

  const liveOf = () => props.row().state === 'done'
  const streamingOf = () => props.row().inputPending === true
  const inputOf = () => props.row().input
  const titleOf = () => viewTitleOf(inputOf())
  const viewOf = (): ViewArgs => viewOfRow(props.row()) ?? viewDraftOf(props.row().input)
  const liveReady = () => canUseTools(liveOf(), ready(), rendered())
  const scale = () => frameScale(viewOf().wide, stageWidth())
  const frameHeight = () => height() ?? 1

  let opened: FrameSession | null = null
  let loaded = false

  const actions: FrameActions = {
    send: (text) => props.deps.send(props.threadId, text),
    draft: (text) => props.deps.draft(props.threadId, text),
    open: (url) => props.deps.openExternal(url),
    loadState: async () => states.get(stateKey) ?? props.deps.loadState(props.threadId, callId),
    saveState: (state) => {
      states.set(stateKey, state)
      return props.deps.saveState(props.threadId, callId, titleOf(), state)
    },
  }

  effect(() => {
    const instance = openFrameSession({
      content: { html: initialView.html, bare: initialView.bare, wide: initialView.wide },
      live: initialRow.state === 'done',
      actions,
      view: {
        post: (message) => {
          const wv = webview()
          if (wv === null) return
          wv.postMessage(JSON.stringify({ __poieticaHost: true, message }))
        },
        look: () => ({ css: tokensCss(), theme: themeNow() }),
        vendorsFor: vendorTextsFor,
        resize: (next) => {
          const measured = Math.max(next, 24)
          heights.set(stateKey, measured)
          height.set(measured)
          ready.set(true)
        },
        fail: (message) => error.set(message),
        ask: (next) => ask.set(next),
        tweaks: (list) => groups.set(list),
        rendered: () => rendered.set(true),
        escape: () => props.onEscape?.(),
      },
    })
    opened = instance
    if (loaded) instance.start()
    return () => {
      if (opened === instance) opened = null
      instance.dispose()
    }
  })

  effect(() => {
    const row = props.row()
    const live = row.state === 'done'
    const next = viewOfRow(row)
    if (next === null || opened === null) return
    if (live) opened.finish({ html: next.html, bare: next.bare, wide: next.wide })
    else opened.preview(next.html)
  })

  effect(() => {
    colorScheme()
    const current = opened
    if (current !== null) current.retheme()
  })

  effect(() => {
    const count = groups().length
    if (count !== 0) return
    let active = true
    void Promise.resolve().then(() => {
      if (active) tweaking.set(false)
    })
    return () => {
      active = false
    }
  })

  const exportCurrent = async (): Promise<void> => {
    if (!liveReady()) return
    try {
      const view = viewOf()
      const path = await props.deps.exportHtml({
        title: titleOf(),
        html: view.html,
        bare: view.bare,
        wide: view.wide,
        css: tokensCss(),
        theme: themeNow(),
        state: opened?.state() ?? EMPTY_STATE,
      })
      if (path === null) return
      props.deps.banner({
        severity: 'success',
        title: `已导出「${titleOf()}」`,
        action: { label: '在文件夹中显示', run: () => props.deps.showInFolder(path) },
      })
    } catch (cause) {
      props.deps.bannerError(cause, '没能导出')
    }
  }

  const copyImage = async (): Promise<void> => {
    if (!liveReady() || capturing()) return
    const ref = viewportRef()
    if (ref === null) return
    capturing.set(true)
    try {
      await painted()
      const rect = await measuredCaptureRect(ref)
      if (rect === null) {
        props.deps.bannerError('界面不在窗口的可见区域里', '没能复制为图片')
        return
      }
      const clipped = captureClipped(rect)
      await props.deps.copyImage(rect)
      props.deps.banner({
        severity: 'success',
        title: '已复制为图片',
        ...(clipped ? { detail: '界面比窗口大，只截了窗口里看得见的那一部分' } : {}),
      })
    } catch (cause) {
      props.deps.bannerError(cause, '没能复制为图片')
    } finally {
      capturing.set(false)
    }
  }

  effect(() => {
    if (props.mode !== 'expanded' || props.onTools === undefined) return
    const onTools = props.onTools
    let active = true
    const clear = (): void => {
      void Promise.resolve().then(() => onTools(null))
    }
    if (!liveReady()) {
      clear()
      return clear
    }
    const tools = (
      <FrameTools
        placement="header"
        hovered={() => true}
        tweaking={tweaking}
        groupCount={() => groups().length}
        capturing={capturing}
        onToggleTweak={() => tweaking.set(!tweaking())}
        onCopy={() => void copyImage()}
        onExport={() => void exportCurrent()}
      />
    )
    void Promise.resolve().then(() => {
      if (active) onTools(tools)
    })
    return () => {
      active = false
      clear()
    }
  })

  return (
    <View
      testID={props.mode === 'inline' ? 'intelligent-ui' : 'intelligent-ui-expanded'}
      style={{ position: 'relative', marginVertical: 4, minWidth: 0 }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
    >
      <FrameViewport
        shell={shell}
        bindRef={(ref) => webview.set(ref)}
        bindViewport={(ref) => viewportRef.set(ref)}
        wide={() => viewOf().wide}
        height={frameHeight}
        scale={scale}
        ready={ready}
        onWidth={(width) => stageWidth.set(width)}
        onLoad={() => {
          loaded = true
          opened?.start()
        }}
        onError={(message) => error.set(`WebView: ${message}`)}
        onMessage={(raw) => {
          const message = parseShellMessage(raw, token)
          if (message !== null) opened?.onFrame(message)
        }}
      />
      <If when={props.mode === 'inline'}>
        <InlineFrameBar
          live={liveOf}
          title={titleOf}
          html={() => viewOf().html}
          streaming={streamingOf}
          toolsVisible={liveReady}
          hovered={hovered}
          tweaking={tweaking}
          capturing={capturing}
          groupCount={() => groups().length}
          onToggleTweak={() => tweaking.set(!tweaking())}
          onCopy={() => void copyImage()}
          onExport={() => void exportCurrent()}
          {...(props.onExpand === undefined ? {} : { onExpand: props.onExpand })}
        />
      </If>
      <If when={liveReady() && tweaking() && groups().length > 0}>
        <TweakPanel groups={groups} onChange={(id, values) => opened?.setTweak(id, values)} />
      </If>
      <If when={ask() !== null}>
        <AskBar
          ask={ask() ?? { kind: 'draft', text: '' }}
          onAct={(next) => performAsk(actions, next)}
          onDone={() => ask.set(null)}
        />
      </If>
      <If when={error() !== null}>
        <FrameError
          error={error() ?? ''}
          onFix={() =>
            props.deps.send(props.threadId, `界面「${titleOf()}」报错：${error() ?? ''}\n请修复后重新展示。`)
          }
        />
      </If>
    </View>
  )
}

function HtmlCard(props: IntelligentUiCardProps) {
  const expanded = signal(false)
  const placeholderHeight = signal<number | null>(null)
  const headerTools = signal<JSX.Element | null>(null)
  const callId = props.row().toolCallId
  const stateKey = `${props.threadId}\u0000${callId}`
  const titles = () => viewTitleOf(props.row().input)

  const inner = () => (
    <HtmlFrame
      row={props.row}
      threadId={props.threadId}
      deps={props.deps}
      stateKey={`${stateKey}\u0000expanded`}
      mode="expanded"
      onTools={(tools) => headerTools.set(tools)}
      onEscape={() => expanded.set(false)}
    />
  )

  return (
    <>
      <If when={!expanded()}>
        <HtmlFrame
          row={props.row}
          threadId={props.threadId}
          deps={props.deps}
          stateKey={stateKey}
          mode="inline"
          onExpand={() => {
            placeholderHeight.set(heights.get(stateKey) ?? null)
            expanded.set(true)
          }}
        />
      </If>
      <If when={expanded()}>
        <ExpandedPlaceholder
          titles={titles}
          minHeight={() => 48 + (placeholderHeight() ?? 0)}
          onCollapse={() => expanded.set(false)}
        />
      </If>
      <ExpandedDialog
        expanded={expanded}
        setExpanded={(open) => expanded.set(open)}
        titles={titles}
        inner={inner}
        tools={() => headerTools()}
      />
    </>
  )
}

export function IntelligentUiCard(props: IntelligentUiCardProps) {
  return (
    <>
      <If when={props.row().state === 'error'}>
        <ViewFailure
          message={failureOf(props.row().error ?? props.row().output)}
          title={viewTitleOf(props.row().input)}
        />
      </If>
      <If when={props.row().state !== 'error'}>
        <If when={props.row().state === 'done' && viewOfRow(props.row()) === null}>
          <ViewFailure message="界面没有内容" title={viewTitleOf(props.row().input)} />
        </If>
        <If when={props.row().state !== 'done' || viewOfRow(props.row()) !== null}>
          <HtmlCard row={props.row} threadId={props.threadId} deps={props.deps} />
        </If>
      </If>
    </>
  )
}
