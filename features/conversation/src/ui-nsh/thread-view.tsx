import { color, Icon, points } from '@poietica/design-system/nsh'
import { Composer } from '@poietica/feature-composer/ui-nsh'
import { List, Text, View } from 'nsh'
import { TextView } from 'nsh/base'
import type { InteractionJSON, Row } from './timeline/model'
import type { QueueItemView, ThreadSession } from './timeline/thread-session'
import { toolLine } from './timeline/tool-line'

/*
 * 对话页：40 页头（标题在左）、时间线、底部输入卡。
 * 几何照 conversation-kit 的 surface.css：页头 block-size = control + 8、正文列 768、
 * 行距正文 11.55 / 折叠行 4、用户气泡 12 圆角、工具行 24 高。
 */

const GRID = 768
const GUTTER = 24
const PROSE_GAP = 11.55
const GLYPH_GAP = 4
/* 输入卡盖在转录上：末尾留出它的高度，最后一行不会被压住（Electron 实测由 useDockClearance 量）。 */
const DOCK_CLEARANCE = 160

export interface ThreadViewProps {
  readonly session: ThreadSession | null
  readonly title: string
  readonly workspaceName: string | null
  readonly error: string | null
}

export function ThreadView(props: ThreadViewProps) {
  const session = () => props.session
  const rows = () => props.session?.rows() ?? []
  const running = () => props.session?.running() === true
  const error = () => props.error

  return (
    <View testID="thread" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
      <View
        testID="thread-header"
        style={{
          height: points('cp-control') + 8,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'flex-end',
          paddingHorizontal: GUTTER,
          backgroundColor: color('cp-ground'),
        }}
      >
        <View
          style={{ height: points('cp-control'), flexDirection: 'row', alignItems: 'center', gap: 2, maxWidth: '55%' }}
        >
          <Icon name="Laptop" color={color('cp-ink-muted')} />
          <View
            style={{ flexShrink: 1, height: points('cp-control-sm'), justifyContent: 'center', paddingHorizontal: 6 }}
          >
            <Text
              testID="thread-title"
              style={{ fontSize: 14, lineHeight: 20, numberOfLines: 1, color: color('cp-ink') }}
            >
              {props.title}
            </Text>
          </View>
          <View
            style={{
              width: points('cp-control-sm'),
              height: points('cp-control-sm'),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="ChevronDown" color={color('cp-ink-subtle')} />
          </View>
        </View>
      </View>

      <View style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        <List
          each={rows()}
          keyExtractor={(row) => row.key}
          initialScrollAtEnd
          header={() => <View style={{ height: GUTTER }} />}
          footer={() => <View style={{ height: DOCK_CLEARANCE }} />}
          style={{ flex: 1, minHeight: 0 }}
        >
          {(row) => <TranscriptRow row={row()} />}
        </List>

        <View
          testID="thread-veil"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: points('cp-line') * 2,
            backgroundColor: color('cp-ground'),
            maskImage:
              'linear-gradient(to bottom, rgb(0 0 0 / 1), rgb(0 0 0 / 0.942) 20%, rgb(0 0 0 / 0.683) 40%, rgb(0 0 0 / 0.317) 60%, rgb(0 0 0 / 0.058) 80%, rgb(0 0 0 / 0) 100%)',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />

        <View
          testID="thread-dock"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            paddingTop: 8,
            paddingBottom: GUTTER,
            paddingHorizontal: GUTTER,
            pointerEvents: 'box-none',
          }}
        >
          <View
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: GUTTER + points('cp-radius'),
              backgroundColor: color('cp-ground'),
            }}
          />
          <View style={{ width: '100%', maxWidth: GRID, alignSelf: 'center', pointerEvents: 'auto' }}>
            <ExtraBars session={session()} />
            {error() === null ? null : (
              <Text
                testID="thread-error"
                style={{ fontSize: 13, lineHeight: 19.5, color: color('cp-timeline-danger-text'), marginBottom: 8 }}
              >
                {error()}
              </Text>
            )}
            <Composer
              workspaceName={props.workspaceName}
              placeholder="继续这条对话"
              running={running()}
              showContext={false}
              onSubmit={(text) => void session()?.send(text)}
              onStop={() => void session()?.cancel()}
            />
          </View>
        </View>
      </View>
    </View>
  )
}

function ExtraBars(props: { session: ThreadSession | null }) {
  const approval = () => props.session?.approval() ?? null
  const queue = () => props.session?.queue() ?? []
  if (props.session === null) return null
  return (
    <>
      {approval() === null ? null : <ApprovalBar session={props.session} interaction={approval() as InteractionJSON} />}
      {queue().length === 0 ? null : <QueueBar session={props.session} items={queue()} />}
    </>
  )
}

function ApprovalBar(props: { session: ThreadSession; interaction: InteractionJSON }) {
  const request = (props.interaction.request ?? {}) as {
    title?: unknown
    detail?: unknown
    message?: unknown
    toolName?: unknown
    planMarkdown?: unknown
  }
  const title = stringField(request.title) ?? stringField(request.toolName) ?? '需要批准'
  const detail = stringField(request.detail) ?? stringField(request.message) ?? stringField(request.planMarkdown)
  const kind = props.interaction.interactionKind

  return (
    <View
      testID="approval-bar"
      style={{
        width: '100%',
        maxWidth: GRID - 32,
        alignSelf: 'center',
        marginBottom: -3,
        minHeight: 36,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingTop: 4,
        paddingBottom: 4,
        paddingLeft: 12,
        paddingRight: 5,
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
        backgroundColor: color('cp-dock-glass'),
      }}
    >
      <Icon name="ShieldAlert" color={color('cp-ink-muted')} />
      <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, numberOfLines: 1, color: color('cp-ink') }}>
        {detail === undefined ? title : `${title}：${detail}`}
      </Text>
      {kind === 'approval' ? (
        <>
          <ActionPill
            label="批准"
            lead
            onPress={() =>
              void props.session.respond({ kind: 'approval', decision: 'approve', scope: 'once', feedback: null })
            }
          />
          <ActionPill
            label="本次会话都批准"
            onPress={() =>
              void props.session.respond({ kind: 'approval', decision: 'approve', scope: 'session', feedback: null })
            }
          />
          <ActionPill
            label="拒绝"
            onPress={() =>
              void props.session.respond({ kind: 'approval', decision: 'reject', scope: 'once', feedback: null })
            }
          />
        </>
      ) : kind === 'plan' ? (
        <>
          <ActionPill
            label="批准"
            lead
            onPress={() => void props.session.respond({ kind: 'plan', decision: 'approve', feedback: null })}
          />
          <ActionPill
            label="拒绝"
            onPress={() => void props.session.respond({ kind: 'plan', decision: 'reject', feedback: null })}
          />
        </>
      ) : (
        <ActionPill label="知道了" lead onPress={() => void props.session.respond({ kind: 'dismiss' })} />
      )}
    </View>
  )
}

function QueueBar(props: { session: ThreadSession; items: readonly QueueItemView[] }) {
  return (
    <View
      testID="queue-bar"
      style={{
        width: '100%',
        maxWidth: GRID - 32,
        alignSelf: 'center',
        marginBottom: -3,
        paddingTop: 4,
        paddingBottom: 4,
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
        backgroundColor: color('cp-dock-glass'),
        gap: 2,
      }}
    >
      <Each of={props.items} key={(item) => item.id}>
        {(item) => (
          <View
            style={{ height: 36, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 5 }}
          >
            <Icon name="Clock" color={color('cp-ink-muted')} />
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, numberOfLines: 1, color: color('cp-ink-muted') }}>
              {item().text}
            </Text>
            <View
              role="button"
              accessibilityLabel="撤回"
              onPress={() => void props.session.withdraw(item().id)}
              hoverStyle={{ backgroundColor: color('cp-hover') }}
              style={{ width: 28, height: 28, borderRadius: 999, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="X" color={color('cp-ink-muted')} size={14} />
            </View>
          </View>
        )}
      </Each>
    </View>
  )
}

function ActionPill(props: { label: string; lead?: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('cp-input-hover') }}
      style={{
        height: 28,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 10,
        borderRadius: 999,
        backgroundColor: props.lead === true ? color('sidebar-accent') : color('cp-hover'),
      }}
    >
      <Text
        style={{
          fontSize: 13,
          lineHeight: 13,
          fontWeight: props.lead === true ? '600' : '500',
          color: color('cp-ink'),
        }}
      >
        {props.label}
      </Text>
    </View>
  )
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function TranscriptRow(props: { row: Row }) {
  return (
    <View style={{ width: '100%', paddingHorizontal: GUTTER, alignItems: 'center' }}>
      <View style={{ width: '100%', maxWidth: GRID }}>
        <RowBody row={props.row} />
      </View>
    </View>
  )
}

function RowBody(props: { row: Row }) {
  const row = props.row
  switch (row.kind) {
    case 'user':
      return (
        <View style={{ paddingVertical: PROSE_GAP, alignItems: 'flex-end' }}>
          <View
            testID={`said-${row.key.split(':').join('-')}`}
            style={{
              maxWidth: 512,
              paddingVertical: 10,
              paddingHorizontal: 14,
              borderRadius: points('radius-xl'),
              backgroundColor: color('cp-timeline-user-surface'),
              borderWidth: row.undelivered === true ? 1 : 0,
              borderColor: color('cp-edge'),
              borderStyle: row.undelivered === true ? 'dashed' : 'solid',
            }}
          >
            <Text style={{ fontSize: 14, lineHeight: 23.1, color: color('cp-timeline-body-ink') }}>{row.text}</Text>
          </View>
        </View>
      )
    case 'assistant':
      return (
        <View style={{ paddingVertical: PROSE_GAP }}>
          {/* 首段自带的 9.8 上距不是这一行的空白：整块上提这一个值，段间距仍在（实测 Electron 首段 margin 为 0）。 */}
          <View style={{ marginTop: -9.8 }}>
            <TextView
              testID={`reply-${row.key}`}
              markdown={row.text}
              selectable
              options={{ streaming: row.streaming }}
              styles={proseStyles()}
            />
          </View>
        </View>
      )
    case 'thinking':
      return (
        <View style={{ paddingVertical: GLYPH_GAP, flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
          <Icon name="Brain" color={color('cp-timeline-quiet-text')} />
          <Text
            style={{
              flex: 1,
              fontSize: 14,
              lineHeight: 24,
              numberOfLines: row.streaming ? 2 : 4,
              color: color('cp-timeline-quiet-text'),
            }}
          >
            {row.text}
          </Text>
        </View>
      )
    case 'tool':
      return (
        <View style={{ paddingVertical: GLYPH_GAP }}>
          <View style={{ height: 24, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name={toolIcon(row.name)} color={color('cp-timeline-quiet-text')} />
            <Text
              testID={`tool-${row.key}`}
              style={{
                flexShrink: 1,
                fontSize: 14,
                lineHeight: 24,
                numberOfLines: 1,
                color: row.state === 'error' ? color('cp-timeline-danger-text') : color('cp-timeline-quiet-text'),
              }}
            >
              {toolLine(row.name, row.input)}
            </Text>
          </View>
        </View>
      )
    case 'notice':
      return (
        <View style={{ paddingVertical: PROSE_GAP }}>
          <Text
            style={{
              fontSize: 14,
              lineHeight: 23.1,
              color: row.level === 'error' ? color('cp-timeline-danger-text') : color('cp-timeline-quiet-text'),
            }}
          >
            {row.text}
          </Text>
        </View>
      )
    case 'interaction':
      return null
  }
}

function toolIcon(name: string): Parameters<typeof Icon>[0]['name'] {
  if (name === 'bash' || name === 'eval' || name === 'python' || name === 'js' || name === 'notebook')
    return 'SquareTerminal'
  if (name === 'read' || name === 'write' || name === 'edit' || name === 'apply_patch') return 'FileText'
  if (name === 'grep' || name === 'search' || name === 'web_search' || name === 'ast_grep') return 'Search'
  if (name === 'glob' || name === 'find') return 'FolderTree'
  if (name === 'fetch' || name === 'browser') return 'Globe'
  if (name === 'todo' || name === 'task') return 'ListChecks'
  if (name === 'think') return 'Brain'
  return 'SlidersHorizontal'
}

function proseStyles() {
  return {
    root: { fontSize: 14, lineHeight: 23.1, color: color('cp-timeline-body-ink') },
    paragraph: { marginTop: 9.8 },
    heading: { marginTop: 13.7, fontWeight: '600' as const },
    heading1: { fontSize: '1.231em' as const, lineHeight: 21.5 },
    heading2: { fontSize: '1.077em' as const, lineHeight: 18.8 },
    heading3: { fontSize: '1em' as const, lineHeight: 17.5 },
    strong: { fontWeight: '600' as const, color: color('cp-timeline-body-ink') },
    link: { color: color('cp-timeline-link-ink'), textDecorationLine: 'underline' as const },
    list: { marginTop: 9.8, marginLeft: -18 },
    listItem: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, marginTop: 3.5 },

    listMarker: { width: 18.9, textAlign: 'right' as const, color: color('cp-timeline-quiet-text') },
    listItemContent: { flex: 1, paddingLeft: 18.9 },
    blockquote: {
      paddingLeft: 12.3,
      borderLeftWidth: 2,
      borderLeftColor: color('cp-hairline'),
      color: color('cp-timeline-quiet-text'),
    },
    code: {
      fontFamily: 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace',
      fontSize: '0.857em' as const,
      backgroundColor: color('cp-timeline-inline-code-surface'),
      borderRadius: 4,
      paddingHorizontal: 4,
    },
    codeBlock: {
      marginTop: 9.8,
      borderWidth: 1,
      borderColor: color('cp-edge'),
      borderRadius: points('radius-xl'),
      padding: 12,
      backgroundColor: color('cp-timeline-output-surface'),
    },
    codeBlockCode: {
      fontFamily: 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace',
      fontSize: 12,
      lineHeight: 19,
    },
    image: { borderRadius: points('radius-md') },
  }
}
