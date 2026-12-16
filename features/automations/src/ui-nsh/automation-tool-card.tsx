import type { IconName } from '@poietica/design-system/nsh'
import { color, Icon, points } from '@poietica/design-system/nsh'
import { reduceMotion, Text, type TextStyle, View, type ViewStyle } from 'nsh'
import { describeMoment } from './automation-view'
import {
  type CardAutomation,
  type CardBody,
  type CardListRow,
  type CardRunRow,
  clockText,
  type RunGlyph,
  type Tone,
  type ToolCardModel,
  type ToolStatus,
  toolCardOf,
} from './tool-card-model'

/*
 * 对话里的「定时任务」工具卡（`/^automation_/`），照 `ui/automation-tool-card.tsx` + `.css` 逐条复刻。
 * 视觉语言全部借时间线：折叠行是 `.timeline-row`（24 高、16 图标、6 间距、悬停提亮、展开才出箭头），
 * 摊开那张纸是 `.timeline-tool__body`（最大 38rem 减 22 缩进、6 上距、8 圆角、drawer 底）。
 * 「这一次调用说了什么」由 tool-card-model.ts 判一次，本文件只画。
 */

const TOOL_MAX = 608
const TOOL_INDENT = 22
const TOOL_BODY_MAX = TOOL_MAX - TOOL_INDENT
const CARD_GAP = 6

/* 这一张纸里的分隔线固定 #3b3b3b（原 CSS 的 --automation-tool-hairline：深色下时间线的发丝线压在
 * 卡片底色上太淡，原版不随主题换）。 */
const CARD_RULE = '#3b3b3b'

/* 与 ToolRow 结构兼容的最小形状：nsh 侧不 import conversation 的模型文件，免得跨功能拖依赖。 */
export interface AutomationToolRow {
  readonly key: string
  readonly name: string
  readonly state: 'running' | 'done' | 'error'
  readonly input?: unknown
  readonly output?: unknown
  readonly error?: string
}

export interface AutomationToolCardProps {
  readonly row: () => AutomationToolRow
  readonly open: () => boolean
  readonly hovered: () => boolean
  readonly hoveredLink: () => boolean
  readonly onToggle: () => void
  readonly onHover: (hovering: boolean) => void
  readonly onHoverLink: (hovering: boolean) => void
  readonly exists: (automationId: string) => boolean
  readonly onOpenAutomation: (automationId: string) => void
  readonly onRunNow: (automationId: string) => void
  readonly onOpenThread: (threadId: string) => void
  readonly now?: () => number
}

export const AUTOMATION_TOOL_NAME = /^automation_/

const RUN_GLYPH: Readonly<Record<RunGlyph, { readonly icon: IconName; readonly label: string }>> = {
  succeeded: { icon: 'CircleCheck', label: '成功' },
  failed: { icon: 'CircleX', label: '失败' },
  running: { icon: 'LoaderCircle', label: '运行中' },
  awaiting: { icon: 'CirclePause', label: '等待批准' },
  cancelled: { icon: 'CircleSlash', label: '已取消' },
  skipped: { icon: 'SkipForward', label: '已跳过' },
}

function tint(css: string, percent: number): string {
  return `color-mix(in srgb, ${css} ${percent}%, transparent)`
}

function toneColor(tone: Tone): string {
  if (tone === 'success') return color('success')
  if (tone === 'warning') return color('warning')
  if (tone === 'danger') return color('destructive')
  return color('cp-timeline-quiet-text')
}

function dotColor(tone: Tone): string {
  return tone === 'quiet' ? tint(color('cp-timeline-quiet-text'), 45) : toneColor(tone)
}

function statusOf(row: AutomationToolRow): ToolStatus {
  if (row.state === 'running') return 'running'
  if (row.state === 'error') return 'failed'
  return 'succeeded'
}

function resultOf(row: AutomationToolRow): unknown {
  if (row.output !== undefined) return row.output
  if (row.error !== undefined) return row.error
  return null
}

export function AutomationToolCard(props: AutomationToolCardProps) {
  const model = (): ToolCardModel => {
    const row = props.row()
    return toolCardOf(row.name, row.input, resultOf(row), statusOf(row))
  }
  const testKey = () => props.row().key.split(':').join('-')
  const expandable = () => {
    const kind = model().body.kind
    return kind !== 'none' && kind !== 'run'
  }
  const runThreadId = (): string | null => {
    const body = model().body
    return body.kind === 'run' ? body.threadId : null
  }
  /* 静态行（不可展开的 run / none）在 DOM 里是 div，没有 button.timeline-row 的悬停提亮。 */
  const lit = () => props.hovered() && expandable()
  const rowInk = () => (lit() ? color('cp-ink') : color('cp-timeline-quiet-text'))
  const now = () => props.now?.() ?? Date.now()

  return (
    <View testID={`automation-tool-${testKey()}`} style={{ gap: 0 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          maxWidth: TOOL_MAX,
          alignSelf: 'stretch',
        }}
      >
        <View
          testID={`automation-row-${testKey()}`}
          role={expandable() ? 'button' : undefined}
          focusable={expandable()}
          accessibilityLabel={model().line}
          accessibilityState={{ expanded: expandable() && props.open() }}
          onPress={() => {
            if (expandable()) props.onToggle()
          }}
          onMouseEnter={() => props.onHover(true)}
          onMouseLeave={() => props.onHover(false)}
          style={{
            flex: '0 1 auto',
            minWidth: 0,
            minHeight: 24,
            maxWidth: TOOL_MAX,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            cursor: expandable() ? 'pointer' : 'auto',
          }}
        >
          <If
            when={model().status === 'running'}
            else={
              <View style={{ width: 16, height: 24, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <Icon name="AlarmClock" color={rowInk()} size={16} />
              </View>
            }
          >
            <View
              style={{
                width: 16,
                height: 24,
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                animationName: reduceMotion() ? 'none' : 'spin',
                animationDuration: '1.2s',
                animationIterationCount: 'infinite',
              }}
            >
              <Icon name="LoaderCircle" color={rowInk()} size={16} />
            </View>
          </If>
          <Text
            testID={`automation-label-${testKey()}`}
            style={{
              flexShrink: 1,
              minWidth: 0,
              fontSize: 14,
              lineHeight: 24,
              numberOfLines: 1,
              color: rowInk(),
            }}
          >
            {model().line}
          </Text>
          <StatusChip model={model} ink={rowInk} />
          <If when={expandable()}>
            <View
              testID={`automation-chevron-${testKey()}`}
              style={{
                width: 16,
                height: 24,
                flexShrink: 0,
                alignItems: 'center',
                justifyContent: 'center',
                rotate: props.open() ? 0 : -90,
                opacity: lit() || props.open() ? 1 : 0,
                transitionProperty: 'all',
                transitionDuration: reduceMotion() ? 0 : 140,
                transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
              }}
            >
              <Icon name="ChevronDown" color={color('cp-timeline-quiet-text')} size={16} />
            </View>
          </If>
        </View>

        <If when={runThreadId() !== null}>
          <View
            testID={`automation-run-link-${testKey()}`}
            role="button"
            focusable
            accessibilityLabel="查看这次运行"
            onPress={() => props.onOpenThread(runThreadId() ?? '')}
            onMouseEnter={() => props.onHoverLink(true)}
            onMouseLeave={() => props.onHoverLink(false)}
            hoverStyle={{ backgroundColor: tint(color('cp-ink'), 7) }}
            style={{
              flexShrink: 0,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              borderRadius: points('cp-radius-item') - 2,
              paddingHorizontal: 6,
              backgroundColor: 'transparent',
              cursor: 'pointer',
              transitionProperty: 'all',
              transitionDuration: reduceMotion() ? 0 : 140,
              transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
            }}
          >
            <Text
              style={{
                fontSize: 13,
                lineHeight: 19.5,
                color: props.hoveredLink() ? color('cp-ink') : color('cp-timeline-quiet-text'),
              }}
            >
              查看这次运行
            </Text>
            <Icon
              name="ArrowUpRight"
              size={14}
              color={props.hoveredLink() ? color('cp-ink') : color('cp-timeline-quiet-text')}
            />
          </View>
        </If>
      </View>

      <If when={model().error !== null}>
        <Text
          testID={`automation-error-${testKey()}`}
          style={{
            marginTop: 2,
            marginLeft: TOOL_INDENT,
            maxWidth: TOOL_BODY_MAX,
            fontSize: 13,
            lineHeight: 19.5,
            color: color('destructive'),
          }}
        >
          {model().error ?? ''}
        </Text>
      </If>

      <If when={expandable() && props.open()}>
        <AutomationBody
          model={model}
          exists={props.exists}
          onOpenAutomation={props.onOpenAutomation}
          onRunNow={props.onRunNow}
          onOpenThread={props.onOpenThread}
          now={now}
          testKey={testKey}
        />
      </If>
    </View>
  )
}

function StatusChip(props: { readonly model: () => ToolCardModel; readonly ink: () => string }) {
  return (
    <>
      <If when={props.model().status === 'running'}>
        <View
          style={{
            flexShrink: 0,
            borderRadius: 999,
            paddingHorizontal: 8,
            backgroundColor: tint(props.ink(), 8),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 19.2, color: props.ink() }}>进行中</Text>
        </View>
      </If>
      <If when={props.model().status === 'failed'}>
        <View
          style={{
            flexShrink: 0,
            borderRadius: 999,
            paddingHorizontal: 8,
            backgroundColor: tint(color('destructive'), 10),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 19.2, color: color('destructive') }}>失败</Text>
        </View>
      </If>
      <If when={props.model().status === 'succeeded' && props.model().hint !== null}>
        <Text
          style={{
            flexShrink: 0,
            fontSize: 13,
            lineHeight: 19.5,
            opacity: 0.75,
            fontVariant: ['tabular-nums'],
            color: color('cp-timeline-quiet-text'),
          }}
        >
          {props.model().hint ?? ''}
        </Text>
      </If>
    </>
  )
}

function bodySurface(extra?: ViewStyle): ViewStyle {
  return {
    marginTop: CARD_GAP,
    marginLeft: TOOL_INDENT,
    maxWidth: TOOL_BODY_MAX,
    borderRadius: points('cp-radius-item'),
    backgroundColor: color('cp-timeline-drawer-surface'),
    overflow: 'hidden',
    ...extra,
  }
}

function AutomationBody(props: {
  readonly model: () => ToolCardModel
  readonly exists: (automationId: string) => boolean
  readonly onOpenAutomation: (automationId: string) => void
  readonly onRunNow: (automationId: string) => void
  readonly onOpenThread: (threadId: string) => void
  readonly now: () => number
  readonly testKey: () => string
}) {
  const body = () => props.model().body
  return (
    <>
      <If when={body().kind === 'automation'}>
        <AutomationCardBody
          body={() => body() as Extract<CardBody, { kind: 'automation' }>}
          exists={props.exists}
          onOpenAutomation={props.onOpenAutomation}
          onRunNow={props.onRunNow}
          now={props.now}
          testKey={props.testKey}
        />
      </If>
      <If when={body().kind === 'list'}>
        <ListBody
          body={() => body() as Extract<CardBody, { kind: 'list' }>}
          onOpenAutomation={props.onOpenAutomation}
          testKey={props.testKey}
        />
      </If>
      <If when={body().kind === 'runs'}>
        <RunsBody
          body={() => body() as Extract<CardBody, { kind: 'runs' }>}
          onOpenThread={props.onOpenThread}
          testKey={props.testKey}
        />
      </If>
      <If when={body().kind === 'report'}>
        <ReportBody body={() => body() as Extract<CardBody, { kind: 'report' }>} testKey={props.testKey} />
      </If>
    </>
  )
}

function AutomationCardBody(props: {
  readonly body: () => Extract<CardBody, { kind: 'automation' }>
  readonly exists: (automationId: string) => boolean
  readonly onOpenAutomation: (automationId: string) => void
  readonly onRunNow: (automationId: string) => void
  readonly now: () => number
  readonly testKey: () => string
}) {
  const automation = () => props.body().automation
  const exists = (id: string): boolean => props.exists(id)
  const currentExists = () => exists(automation().id)
  return (
    <View
      testID={`automation-body-${props.testKey()}`}
      style={bodySurface({
        paddingTop: 12,
        paddingHorizontal: 14,
        paddingBottom: 10,
        gap: CARD_GAP,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12, minWidth: 0 }}>
        <Text
          style={{
            flex: '1 1 auto',
            minWidth: 0,
            fontSize: 14,
            lineHeight: 21,
            fontWeight: '560',
            numberOfLines: 1,
            color: color('cp-ink'),
          }}
        >
          {automation().title}
        </Text>
        <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={{
              width: 6,
              height: 6,
              flexShrink: 0,
              borderRadius: 3,
              backgroundColor: dotColor(currentExists() ? automation().state.tone : 'quiet'),
            }}
          />
          <Text style={{ fontSize: 12, lineHeight: 18, color: color('cp-timeline-quiet-text') }}>
            {currentExists() ? automation().state.label : '已删除'}
          </Text>
        </View>
      </View>

      <NextLine automation={automation} now={props.now} />

      <If when={props.body().changed.length > 0}>
        <Text style={{ fontSize: 13, lineHeight: 19.5, color: color('cp-timeline-quiet-text') }}>
          已修改：{props.body().changed.join('、')}
        </Text>
      </If>

      <If when={automation().prompt !== ''}>
        <Text
          style={{
            marginTop: 2,
            fontSize: 13,
            lineHeight: 19.5,
            numberOfLines: 2,
            color: color('cp-timeline-quiet-text'),
          }}
        >
          {automation().prompt}
        </Text>
      </If>

      <If when={automation().issue !== null}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="TriangleAlert" size={14} color={color('warning')} />
          <Text style={{ fontSize: 13, lineHeight: 19.5, color: color('warning') }}>{automation().issue ?? ''}</Text>
        </View>
      </If>

      <View
        style={{
          marginTop: 6,
          paddingTop: 8,
          borderTopWidth: 0,
          boxShadow: `inset 0 1px 0 ${CARD_RULE}`,
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          rowGap: 4,
          columnGap: 16,
        }}
      >
        <Each of={automation().meta} key={(row) => row.label}>
          {(row) => (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
              <Text
                style={{
                  flexShrink: 0,
                  width: 36,
                  fontSize: 12,
                  lineHeight: 18,
                  color: color('cp-timeline-quiet-text'),
                }}
              >
                {row().label}
              </Text>
              <Text
                style={{
                  flexShrink: 1,
                  minWidth: 0,
                  fontSize: 13,
                  lineHeight: 19.5,
                  numberOfLines: 1,
                  color: color('cp-ink'),
                }}
              >
                {row().value}
              </Text>
            </View>
          )}
        </Each>
      </View>

      <View
        style={{
          marginTop: 4,
          paddingTop: 8,
          boxShadow: `inset 0 1px 0 ${CARD_RULE}`,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          rowGap: 6,
          columnGap: 12,
        }}
      >
        <If when={automation().upcoming.length > 0} else={<View />}>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 18,
              fontVariant: ['tabular-nums'],
              color: color('cp-timeline-quiet-text'),
            }}
          >
            接下来 {automation().upcoming.join(' · ')}
          </Text>
        </If>
        <If when={currentExists()}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <CardAction
              testID={`automation-run-now-${automation().id}`}
              label="立即运行"
              icon="Play"
              iconSide="lead"
              onPress={() => props.onRunNow(automation().id)}
            />
            <CardAction
              testID={`automation-open-${automation().id}`}
              label="打开任务"
              icon="ArrowUpRight"
              iconSide="trail"
              onPress={() => props.onOpenAutomation(automation().id)}
            />
          </View>
        </If>
      </View>
    </View>
  )
}

function NextLine(props: { readonly automation: () => CardAutomation; readonly now: () => number }) {
  const next = () => props.automation().nextRunAt
  const when = (): string | null => {
    const at = next()
    return at === null ? null : clockText(at, props.automation().timeZone)
  }
  const planStyle: TextStyle = {
    fontSize: 13,
    lineHeight: 19.5,
    fontVariant: 'tabular-nums',
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, alignItems: 'center' }}>
      <Text style={{ ...planStyle, color: color('cp-ink') }}>{props.automation().plan}</Text>
      <If when={next() !== null && when() !== null}>
        <If
          when={props.automation().once}
          else={
            <>
              <Text style={{ ...planStyle, color: color('cp-timeline-quiet-text') }}>·</Text>
              <View style={{ flexDirection: 'row' }}>
                <Text style={{ ...planStyle, color: color('cp-ink') }}>下次 {when() ?? ''}</Text>
                <Text style={{ ...planStyle, color: color('cp-timeline-quiet-text') }}>
                  （{describeMoment(next() ?? 0, props.now())}）
                </Text>
              </View>
            </>
          }
        >
          <Text style={{ ...planStyle, color: color('cp-timeline-quiet-text') }}>
            （{describeMoment(next() ?? 0, props.now())}）
          </Text>
        </If>
      </If>
    </View>
  )
}

function CardAction(props: {
  readonly testID: string
  readonly label: string
  readonly icon: IconName
  readonly iconSide: 'lead' | 'trail'
  readonly onPress: () => void
}) {
  return (
    <View
      testID={props.testID}
      role="button"
      focusable
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: tint(color('cp-ink'), 7) }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        minHeight: 26,
        borderRadius: points('cp-radius-item') - 2,
        paddingHorizontal: 8,
        backgroundColor: 'transparent',
        cursor: 'pointer',
        transitionProperty: 'background-color',
        transitionDuration: reduceMotion() ? 0 : 140,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <If when={props.iconSide === 'lead'}>
        <Icon name={props.icon} size={14} color={color('cp-ink')} />
      </If>
      <Text style={{ fontSize: 13, lineHeight: 19.5, color: color('cp-ink') }}>{props.label}</Text>
      <If when={props.iconSide === 'trail'}>
        <Icon name={props.icon} size={14} color={color('cp-ink')} />
      </If>
    </View>
  )
}

function EmptyNote(props: { readonly text: string; readonly testKey: () => string }) {
  return (
    <Text
      testID={`automation-empty-${props.testKey()}`}
      style={{
        marginTop: 4,
        marginLeft: TOOL_INDENT,
        fontSize: 13,
        lineHeight: 19.5,
        color: color('cp-timeline-quiet-text'),
      }}
    >
      {props.text}
    </Text>
  )
}

function ListBody(props: {
  readonly body: () => Extract<CardBody, { kind: 'list' }>
  readonly onOpenAutomation: (automationId: string) => void
  readonly testKey: () => string
}) {
  return (
    <If when={props.body().rows.length > 0} else={<EmptyNote text="还没有定时任务" testKey={props.testKey} />}>
      <View testID={`automation-body-${props.testKey()}`} style={bodySurface({ padding: 4 })}>
        <Each of={props.body().rows} key={(row) => row.id}>
          {(row) => <ListRow row={row} onPress={() => props.onOpenAutomation(row().id)} />}
        </Each>
        <If when={props.body().more > 0}>
          <Text
            style={{
              paddingTop: 4,
              paddingHorizontal: 10,
              paddingBottom: 6,
              fontSize: 12,
              lineHeight: 18,
              color: color('cp-timeline-quiet-text'),
            }}
          >
            还有 {props.body().more}
            {'\u00A0'}个
          </Text>
        </If>
      </View>
    </If>
  )
}

function ListRow(props: { readonly row: () => CardListRow; readonly onPress: () => void }) {
  return (
    <View
      testID={`automation-item-${props.row().id}`}
      role="button"
      focusable
      accessibilityLabel={props.row().title}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: tint(color('cp-ink'), 6) }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        width: '100%',
        minHeight: 32,
        borderRadius: points('cp-radius-item') - 2,
        paddingHorizontal: 10,
        backgroundColor: 'transparent',
        cursor: 'pointer',
      }}
    >
      <View
        style={{ width: 6, height: 6, flexShrink: 0, borderRadius: 3, backgroundColor: dotColor(props.row().tone) }}
      />
      <Text
        style={{
          flexShrink: 1,
          minWidth: 0,
          fontSize: 13,
          lineHeight: 19.5,
          numberOfLines: 1,
          color: color('cp-ink'),
        }}
      >
        {props.row().title}
      </Text>
      <Text
        style={{
          flexShrink: 0,
          fontSize: 13,
          lineHeight: 19.5,
          fontVariant: ['tabular-nums'],
          color: color('cp-timeline-quiet-text'),
        }}
      >
        {props.row().plan}
      </Text>
      <If when={props.row().last !== null}>
        <Text
          style={{
            marginLeft: 'auto',
            flexShrink: 0,
            fontSize: 12,
            lineHeight: 18,
            fontVariant: ['tabular-nums'],
            color: props.row().lastTone === 'quiet' ? color('cp-timeline-quiet-text') : toneColor(props.row().lastTone),
          }}
        >
          {props.row().last ?? ''}
        </Text>
      </If>
    </View>
  )
}

function RunsBody(props: {
  readonly body: () => Extract<CardBody, { kind: 'runs' }>
  readonly onOpenThread: (threadId: string) => void
  readonly testKey: () => string
}) {
  return (
    <If when={props.body().rows.length > 0} else={<EmptyNote text="还没有运行记录" testKey={props.testKey} />}>
      <View testID={`automation-body-${props.testKey()}`} style={bodySurface({ padding: 4 })}>
        <Each of={props.body().rows} key={(row) => row.id}>
          {(row) => <RunRow row={row} onOpenThread={props.onOpenThread} />}
        </Each>
      </View>
    </If>
  )
}

function RunRow(props: { readonly row: () => CardRunRow; readonly onOpenThread: (threadId: string) => void }) {
  const glyph = () => RUN_GLYPH[props.row().glyph]
  const glyphColor = () => {
    const g = props.row().glyph
    if (g === 'succeeded') return color('success')
    if (g === 'failed') return color('destructive')
    if (g === 'awaiting') return color('warning')
    return color('cp-timeline-quiet-text')
  }
  return (
    <View
      testID={`automation-run-${props.row().id}`}
      role={props.row().threadId === null ? undefined : 'button'}
      focusable={props.row().threadId !== null}
      accessibilityLabel={props.row().text ?? glyph().label}
      onPress={() => {
        const threadId = props.row().threadId
        if (threadId !== null) props.onOpenThread(threadId)
      }}
      hoverStyle={props.row().threadId === null ? undefined : { backgroundColor: tint(color('cp-ink'), 6) }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        width: '100%',
        minHeight: 32,
        borderRadius: points('cp-radius-item') - 2,
        paddingHorizontal: 10,
        backgroundColor: 'transparent',
        cursor: props.row().threadId === null ? 'default' : 'pointer',
      }}
    >
      <View
        accessibilityLabel={glyph().label}
        style={{ width: 14, height: 14, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name={glyph().icon} size={14} color={glyphColor()} />
      </View>
      <Text
        style={{
          flexShrink: 0,
          fontSize: 13,
          lineHeight: 19.5,
          fontVariant: ['tabular-nums'],
          color: color('cp-timeline-quiet-text'),
        }}
      >
        {props.row().when}
      </Text>
      <If when={props.row().tag !== null}>
        <View
          style={{
            flexShrink: 0,
            borderRadius: 4,
            paddingHorizontal: 5,
            backgroundColor: tint(color('cp-timeline-quiet-text'), 7),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 19.2, color: color('cp-timeline-quiet-text') }}>
            {props.row().tag ?? ''}
          </Text>
        </View>
      </If>
      <Text
        style={{
          flex: '1 1 auto',
          minWidth: 0,
          fontSize: 13,
          lineHeight: 19.5,
          numberOfLines: 1,
          color: color('cp-timeline-quiet-text'),
        }}
      >
        {props.row().text ?? glyph().label}
      </Text>
    </View>
  )
}

function ReportBody(props: {
  readonly body: () => Extract<CardBody, { kind: 'report' }>
  readonly testKey: () => string
}) {
  return (
    <View
      testID={`automation-body-${props.testKey()}`}
      style={bodySurface({
        paddingVertical: 10,
        paddingHorizontal: 14,
        gap: 4,
        boxShadow: props.body().attention ? `inset 2px 0 0 ${color('warning')}` : undefined,
      })}
    >
      <If when={props.body().attention}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="TriangleAlert" size={14} color={color('warning')} />
          <Text style={{ fontSize: 12, lineHeight: 18, fontWeight: '560', color: color('warning') }}>需要你关注</Text>
        </View>
      </If>
      <Text style={{ fontSize: 13, lineHeight: 20.15, color: color('cp-ink') }}>{props.body().summary}</Text>
    </View>
  )
}
