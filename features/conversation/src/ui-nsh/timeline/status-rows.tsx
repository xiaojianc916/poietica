import { color, css, hairline, Icon, points } from '@poietica/design-system/nsh'
import { Clipboard, effect, type JSX, Scroll, signal, Text, View } from 'nsh'
import { TextView } from 'nsh/base'
import type { CompactionRow, NoticeRow, RetryRow } from './model'
import { toolProseStyles } from './prose-styles'
import { ShimmerText } from './shimmer-text'

/*
 * 时间线的三种状态行，照 `ui/timeline/view/` 的 compaction-status / retry-status / error-notice 逐条复刻：
 * 压缩（marker compaction）、自动重试（notice source=auto_retry）、错误/告警提示（其余 notice 帧）。
 * 压缩与重试和工具调用共用同一套折叠行与抽屉（24 高、16 图标、6 间距、38rem 量度、22 缩进、8 圆角 drawer 底），
 * 错误提示是两侧渐隐线夹着居中的一行，点一下复制完整原文。
 */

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

function useCopied(): { readonly copied: () => boolean; readonly copy: (text: string) => void } {
  const copied = signal(false)
  let timer: number | undefined
  effect(() => () => {
    if (timer !== undefined) clearTimeout(timer)
  })
  return {
    copied,
    copy: (text: string) => {
      void Clipboard.writeText(text)
        .then((result) => {
          if (result === 'failed') return
          copied.set(true)
          if (timer !== undefined) clearTimeout(timer)
          timer = setTimeout(() => copied.set(false), COPY_MS) as unknown as number
        })
        .catch(() => undefined)
    },
  }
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
  const ink = () => (props.hovered && props.expandable ? color('cp-ink') : color('cp-timeline-quiet-text'))
  return (
    <View style={{ paddingVertical: GLYPH_GAP }}>
      <View
        testID={props.testID}
        role={props.expandable ? 'button' : undefined}
        focusable={props.expandable}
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
          cursor: props.expandable ? 'pointer' : 'auto',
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
            base={color('cp-timeline-quiet-text')}
            sweep={color('cp-ink')}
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
              transitionDuration: 140,
              transitionTimingFunction: 'cubic-bezier(0.2, 0, 0, 1)',
            }}
          >
            <Icon name="ChevronDown" color={ink()} />
          </View>
        ) : null}
      </View>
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
        borderRadius: points('cp-radius-item'),
        backgroundColor: color('cp-timeline-drawer-surface'),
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
  const ink = () => (hovering() || props.copied() ? color('cp-ink') : color('cp-timeline-quiet-text'))
  return (
    <View
      testID={props.testID}
      role="button"
      focusable
      accessibilityLabel={props.copied() ? props.copiedLabel : props.label}
      onPress={props.onPress}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      style={{
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        height: 24,
        paddingHorizontal: 6,
        borderRadius: points('radius-sm'),
        backgroundColor: hovering() || props.copied() ? color('cp-hover') : 'transparent',
        cursor: 'pointer',
        transitionProperty: 'all',
        transitionDuration: 100,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <Icon name={props.copied() ? 'Check' : 'Copy'} size={14} color={ink()} />
      <Text style={{ fontSize: 13, lineHeight: 19.5, color: ink() }}>
        {props.copied() ? props.copiedLabel : props.label}
      </Text>
    </View>
  )
}

/* ── 压缩 ─────────────────────────────────────────────────────────────── */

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
  const { copied, copy } = useCopied()
  const key = () => props.row.key.split(':').join('-')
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
                color: color('cp-ink-muted'),
              }}
            >
              {notes() ?? ''}
            </Text>
          )}
          <If when={caption() !== null}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <Text
                testID={`compaction-caption-${key()}`}
                style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 19.5, color: color('cp-timeline-quiet-text') }}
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

/* ── 自动重试 ─────────────────────────────────────────────────────────── */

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
  const { copied, copy } = useCopied()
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
              style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 19.5, color: color('cp-timeline-quiet-text') }}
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
                  <Text style={{ fontSize: 13, lineHeight: 19.5, color: color('cp-timeline-quiet-text') }}>
                    {requestsOf(run())}
                  </Text>
                  <Text style={{ fontSize: 13, lineHeight: 19.5, color: color('cp-ink-muted') }}>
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

/* ── 错误 / 告警提示 ─────────────────────────────────────────────────── */

export function ErrorNoticeView(props: { readonly row: NoticeRow }) {
  const hovering = signal(false)
  const { copied, copy } = useCopied()
  const warning = () => props.row.level === 'warning'
  const verb = () => (warning() ? '提示' : '报错')
  const markColor = () => {
    if (copied()) return color('cp-ink')
    if (warning()) return color('cp-timeline-quiet-text')
    return color('cp-timeline-danger-text')
  }
  const textColor = () => (hovering() || copied() ? color('cp-ink') : color('cp-timeline-quiet-text'))
  const fade = css('cp-error-rule-fade')
  return (
    <View
      testID={`notice-${props.row.key.split(':').join('-')}`}
      accessibilityLiveRegion={warning() ? 'polite' : 'assertive'}
      style={{
        paddingVertical: PROSE_GAP,
        flexDirection: 'row',
        alignItems: 'center',
        gap: points('cp-timeline-error-gap'),
      }}
    >
      <View
        style={{
          flex: 1,
          minWidth: 12,
          height: hairline(),
          backgroundImage: `linear-gradient(to right, transparent, ${color('cp-error-rule')} ${fade})`,
        }}
      />
      <View
        testID={`notice-copy-${props.row.key.split(':').join('-')}`}
        role="button"
        accessibilityLabel={copied() ? `${verb()}信息已复制` : `复制完整${verb()}信息`}
        onPress={() => copy(props.row.text)}
        onMouseEnter={() => hovering.set(true)}
        onMouseLeave={() => hovering.set(false)}
        style={{
          flex: '0 1 auto',
          minWidth: 0,
          maxWidth: 480,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          cursor: 'pointer',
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
      </View>
      <View
        style={{
          flex: 1,
          minWidth: 12,
          height: hairline(),
          backgroundImage: `linear-gradient(to left, transparent, ${color('cp-error-rule')} ${fade})`,
        }}
      />
    </View>
  )
}
