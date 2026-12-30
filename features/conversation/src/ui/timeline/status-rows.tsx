import { copyFeedback, hairline, Icon, textSelectionMenu } from '@poietica/design-system'
import { type JSX, reduceMotion, Scroll, signal, Text, token, View } from 'nsh'
import { TextView } from 'nsh/base'
import { Button } from 'nsh-ui'
import type { CompactionRow, NoticeRow, RetryRow } from './model'
import { toolProseStyles } from './prose-styles'
import { ShimmerText } from './shimmer-text'

const TOOL_MAX = 608
const TOOL_INDENT = 22
const TOOL_BODY_MAX = TOOL_MAX - TOOL_INDENT
const PANEL_MAX = 224
const GLYPH_GAP = 4
const PROSE_GAP = 11.55
const COPY_MS = 2200

function formatTokens(value: number): string {
  const scaled = (candidate: number): string =>
    candidate >= 100 ? String(Math.round(candidate)) : String(Math.round(candidate * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

export interface CollapsibleStatusProps<R> {
  readonly row: R
  readonly open: () => boolean
  readonly hovered: () => boolean
  readonly onToggle: () => void
  readonly onHover: (hovering: boolean) => void
}

function StatusRowFrame(props: {
  readonly testID: string
  readonly label: string
  readonly expandable: boolean
  readonly open: boolean
  readonly hovered: boolean
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly running: boolean
  readonly onToggle: () => void
  readonly onHover: (hovering: boolean) => void
  readonly children: JSX.Element
}) {
  const ink = () => (props.hovered && props.expandable ? token('foreground') : token('cp-ink-subtle'))
  return (
    <View style={{ paddingVertical: GLYPH_GAP }}>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
        testID={props.testID}
        disabled={!props.expandable}
        accessibilityLabel={props.label}
        accessibilityState={{ expanded: props.expandable && props.open }}
        onPress={() => {
          if (props.expandable) props.onToggle()
        }}
        onMouseEnter={() => props.onHover(true)}
        onMouseLeave={() => props.onHover(false)}
        style={{
          minHeight: 24,
          maxWidth: TOOL_MAX,
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <Icon name={props.icon} color={ink()} />
        <If
          when={props.running}
          else={
            <Text
              style={{
                flexShrink: 1,
                minWidth: 0,
                fontSize: 14,
                lineHeight: 24,
                numberOfLines: 1,
                color: ink(),
              }}
            >
              {props.label}
            </Text>
          }
        >
          <ShimmerText
            active
            base={token('cp-ink-subtle')}
            sweep={token('foreground')}
            shrink
            text={props.label}
            textStyle={{ fontSize: 14, lineHeight: 24, numberOfLines: 1 }}
          />
        </If>
        {props.expandable ? (
          <View
            testID={`${props.testID}-chevron`}
            style={{
              width: 16,
              height: 16,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: props.open || props.hovered ? 1 : 0,
              rotate: props.open ? 0 : -90,
              transitionProperty: 'all',
              transitionDuration: reduceMotion() ? 0 : 140,
              transitionTimingFunction: 'cubic-bezier(0.2, 0, 0, 1)',
            }}
          >
            <Icon name="ChevronDown" color={ink()} />
          </View>
        ) : null}
      </Button>
      {props.children}
    </View>
  )
}

function StatusDrawer(props: { readonly testID: string; readonly children: JSX.Element }) {
  return (
    <View
      testID={props.testID}
      style={{
        marginTop: 6,
        marginLeft: TOOL_INDENT,
        maxWidth: TOOL_BODY_MAX,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-timeline-drawer-surface'),
        overflow: 'hidden',
      }}
    >
      <Scroll style={{ maxHeight: PANEL_MAX }}>
        <View style={{ paddingVertical: 10, paddingHorizontal: 12 }}>{props.children}</View>
      </Scroll>
    </View>
  )
}

function CopyButton(props: {
  readonly testID: string
  readonly copied: () => boolean
  readonly label: string
  readonly copiedLabel: string
  readonly onPress: () => void
}) {
  const hovering = signal(false)
  const ink = () => (hovering() || props.copied() ? token('foreground') : token('cp-ink-subtle'))
  return (
    <Button
      variant="ghost"
      testID={props.testID}
      accessibilityLabel={props.copied() ? props.copiedLabel : props.label}
      class="h-6 shrink-0 justify-start gap-1 rounded-md px-1.5 py-0 font-normal corner-squircle"
      onPress={props.onPress}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: token('cp-hover') }}
      style={{
        height: 24,
        gap: 4,
        paddingHorizontal: 6,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: hovering() || props.copied() ? token('cp-hover') : 'transparent',
        transitionProperty: 'all',
        transitionDuration: reduceMotion() ? 0 : 100,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <Icon name={props.copied() ? 'Check' : 'Copy'} size={14} color={ink()} />
      <Text style={{ fontSize: 13, lineHeight: 19.5, color: ink() }}>
        {props.copied() ? props.copiedLabel : props.label}
      </Text>
    </Button>
  )
}

function completedCompactionLabel(row: CompactionRow): string {
  const head = row.handoff ? '已交接' : '上下文已压缩'
  if (row.tokensBefore !== undefined && row.tokensAfter !== undefined) {
    const span = `${formatTokens(row.tokensBefore)} → ${formatTokens(row.tokensAfter)}`
    return row.handoff ? `${head} · 上下文 ${span}` : `${head} ${span}`
  }
  return row.tokensBefore === undefined ? head : `${head}（原 ${formatTokens(row.tokensBefore)}）`
}

export function compactionLabel(row: CompactionRow): string {
  if (row.state === 'completed') return completedCompactionLabel(row)
  if (row.state === 'cancelled') return row.handoff ? '已取消交接' : '已取消压缩'
  if (row.state === 'failed') return row.handoff ? '交接失败' : '上下文压缩失败'
  return row.handoff ? '正在生成交接文档…' : '正在压缩上下文…'
}

export function compactionCaption(row: CompactionRow): string | null {
  if (row.superseded === true) return '这份摘要已被后一次压缩取代。'
  if (row.summary === undefined) return null
  return row.handoff ? '之后的对话以这份交接文档为上下文继续。' : '较早的对话已替换为这份摘要。'
}

function compactionNotes(row: CompactionRow): string | null {
  const parts = [row.error, row.warning].filter((part): part is string => part !== undefined && part !== '')
  return parts.length === 0 ? null : parts.join('\n\n')
}

export function CompactionRowView(props: CollapsibleStatusProps<CompactionRow>) {
  const label = () => compactionLabel(props.row)
  const caption = () => compactionCaption(props.row)
  const notes = () => compactionNotes(props.row)
  const expandable = () => notes() !== null || caption() !== null
  const summary = () => (props.row.superseded === true ? undefined : props.row.summary)
  const noun = () => (props.row.handoff ? '交接文档' : '摘要')
  const { copied, copy } = copyFeedback(COPY_MS)
  const key = () => props.row.key.split(':').join('-')
  const menu = textSelectionMenu()
  return (
    <StatusRowFrame
      testID={`compaction-row-${key()}`}
      label={label()}
      expandable={expandable()}
      open={props.open()}
      hovered={props.hovered()}
      icon="FoldVertical"
      running={props.row.state === 'running'}
      onToggle={props.onToggle}
      onHover={props.onHover}
    >
      <If when={expandable() && props.open()}>
        <StatusDrawer testID={`compaction-body-${key()}`}>
          {notes() === null ? null : (
            <Text
              testID={`compaction-notes-${key()}`}
              style={{
                marginBottom: caption() === null ? 0 : 8,
                fontSize: 13,
                lineHeight: 19.5,
                color: token('muted-foreground'),
              }}
            >
              {notes() ?? ''}
            </Text>
          )}
          <If when={caption() !== null}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <Text
                testID={`compaction-caption-${key()}`}
                style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 19.5, color: token('cp-ink-subtle') }}
              >
                {caption() ?? ''}
              </Text>
              <If when={summary() !== undefined}>
                <CopyButton
                  testID={`compaction-copy-${key()}`}
                  copied={copied}
                  label={`复制${noun()}`}
                  copiedLabel={`${noun()}已复制`}
                  onPress={() => copy(summary() ?? '')}
                />
              </If>
            </View>
            <If when={summary() !== undefined}>
              <TextView
                testID={`compaction-summary-${key()}`}
                markdown={summary() ?? ''}
                selectable
                ref={menu.ref}
                contextMenu={menu.contextMenu}
                onContextMenuSelect={menu.onContextMenuSelect}
                codeBlockLanguageLabel={false}
                codeBlockScrollbar={false}
                styles={toolProseStyles()}
              />
            </If>
          </If>
        </StatusDrawer>
      </If>
    </StatusRowFrame>
  )
}

interface ErrorRun {
  readonly from: number
  readonly to: number
  readonly text: string
}

export function retryRuns(row: RetryRow): readonly ErrorRun[] {
  const runs: ErrorRun[] = []
  row.errors.forEach((text, index) => {
    const request = index + 1
    const last = runs.at(-1)
    if (last !== undefined && last.text === text) runs[runs.length - 1] = { ...last, to: request }
    else runs.push({ from: request, to: request, text })
  })
  return runs
}

export function retryLabel(row: RetryRow): string {
  if (row.state === 'running') {
    return row.maxAttempts > 0 ? `正在重试 ${String(row.attempt)}/${String(row.maxAttempts)}` : '正在重试…'
  }
  if (row.state === 'cancelled') return '已停止重试'
  return row.attempt > 0 ? `重试 ${String(row.attempt)} 次仍失败` : '请求失败'
}

export function requestsOf(run: ErrorRun): string {
  return run.from === run.to ? `第 ${String(run.from)} 次请求` : `第 ${String(run.from)}–${String(run.to)} 次请求`
}

export function RetryRowView(props: CollapsibleStatusProps<RetryRow>) {
  const runs = () => retryRuns(props.row)
  const label = () => retryLabel(props.row)
  const expandable = () => runs().length > 0
  const failedCount = () => runs().reduce((count, run) => count + run.to - run.from + 1, 0)
  const copyText = () =>
    runs()
      .map((run) => `${requestsOf(run)}：${run.text}`)
      .join('\n\n')
  const { copied, copy } = copyFeedback(COPY_MS)
  const key = () => props.row.key.split(':').join('-')
  return (
    <StatusRowFrame
      testID={`retry-row-${key()}`}
      label={label()}
      expandable={expandable()}
      open={props.open()}
      hovered={props.hovered()}
      icon={props.row.state === 'failed' ? 'WifiOff' : 'Wifi'}
      running={props.row.state === 'running'}
      onToggle={props.onToggle}
      onHover={props.onHover}
    >
      <If when={expandable() && props.open()}>
        <StatusDrawer testID={`retry-body-${key()}`}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <Text
              testID={`retry-caption-${key()}`}
              style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 19.5, color: token('cp-ink-subtle') }}
            >
              {String(failedCount())} 次请求失败
            </Text>
            <CopyButton
              testID={`retry-copy-${key()}`}
              copied={copied}
              label="复制报错"
              copiedLabel="报错已复制"
              onPress={() => copy(copyText())}
            />
          </View>
          <View testID={`retry-log-${key()}`} style={{ flexDirection: 'column', gap: 10 }}>
            <Each of={runs()} key={(run) => `${run.from}-${run.to}`}>
              {(run) => (
                <View style={{ flexDirection: 'column', gap: 2, minWidth: 0 }}>
                  <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('cp-ink-subtle') }}>
                    {requestsOf(run())}
                  </Text>
                  <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('muted-foreground') }}>
                    {run().text === '' ? '（没有报错信息）' : run().text}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </StatusDrawer>
      </If>
    </StatusRowFrame>
  )
}

export function ErrorNoticeView(props: { readonly row: NoticeRow }) {
  const hovering = signal(false)
  const { copied, copy } = copyFeedback(COPY_MS)
  const warning = () => props.row.level === 'warning'
  const verb = () => (warning() ? '提示' : '报错')
  const markColor = () => {
    if (copied()) return token('foreground')
    if (warning()) return token('cp-ink-subtle')
    return token('destructive')
  }
  const textColor = () => (hovering() || copied() ? token('foreground') : token('cp-ink-subtle'))
  const fade = token('cp-error-rule-fade')
  return (
    <View
      testID={`notice-${props.row.key.split(':').join('-')}`}
      accessibilityLiveRegion={warning() ? 'polite' : 'assertive'}
      style={{
        paddingVertical: PROSE_GAP,
        flexDirection: 'row',
        alignItems: 'center',
        gap: token('cp-timeline-error-gap'),
      }}
    >
      <View
        style={{
          flex: 1,
          minWidth: 12,
          height: hairline(),
          backgroundImage: `linear-gradient(to right, transparent, ${token('divider')} ${fade})`,
        }}
      />
      <Button
        variant="ghost"
        testID={`notice-copy-${props.row.key.split(':').join('-')}`}
        accessibilityLabel={copied() ? `${verb()}信息已复制` : `复制完整${verb()}信息`}
        class="max-w-120 min-w-0 shrink justify-start gap-1.5 whitespace-normal rounded-md px-0 py-0 font-normal corner-squircle"
        onPress={() => copy(props.row.text)}
        onMouseEnter={() => hovering.set(true)}
        onMouseLeave={() => hovering.set(false)}
        style={{
          flex: '0 1 auto',
          minWidth: 0,
          maxWidth: 480,
          gap: 6,
        }}
      >
        <Icon name={copied() ? 'Check' : warning() ? 'TriangleAlert' : 'CircleAlert'} size={14} color={markColor()} />
        <Text
          style={{
            flexShrink: 1,
            minWidth: 0,
            fontSize: 12,
            lineHeight: 16.8,
            numberOfLines: 1,
            color: textColor(),
          }}
        >
          {props.row.text}
        </Text>
      </Button>
      <View
        style={{
          flex: 1,
          minWidth: 12,
          height: hairline(),
          backgroundImage: `linear-gradient(to left, transparent, ${token('divider')} ${fade})`,
        }}
      />
    </View>
  )
}
