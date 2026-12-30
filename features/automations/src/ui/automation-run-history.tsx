import { Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import {
  type AutomationRunView,
  describeMoment,
  formatDateTime,
  isTerminal,
  RUN_LABELS,
  TRIGGER_LABELS,
} from './automation-view'

export interface AutomationRunHistoryProps {
  readonly runs: () => readonly AutomationRunView[]
  readonly title: () => string
  readonly onOpenThread: (threadId: string) => void
  readonly onCancel: (runId: string) => void
}

function outcomeColor(outcome: AutomationRunView['outcome']): string {
  if (outcome === 'failed') return token('destructive')
  if (outcome === 'skipped' || outcome === 'cancelled') return token('muted-foreground')
  return token('foreground')
}

export function AutomationRunHistory(props: AutomationRunHistoryProps) {
  return (
    <If when={props.runs().length > 0} else={<AutomationRunEmpty />}>
      {() => (
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
            这里只显示保留的最近运行记录；对话正文单独保留。
          </Text>
          <View
            style={{
              borderWidth: 1,
              borderColor: token('divider'),
              borderRadius: token('radius-lg'),
              borderCurve: 'continuous',
              backgroundColor: token('background'),
              overflow: 'hidden',
            }}
          >
            <Each of={props.runs()} key={(run) => run.id}>
              {(run, index) => (
                <RunRow
                  run={run()}
                  first={index() === 0}
                  title={props.title()}
                  onCancel={props.onCancel}
                  onOpenThread={props.onOpenThread}
                />
              )}
            </Each>
          </View>
        </View>
      )}
    </If>
  )
}

function RunRow(props: {
  readonly run: AutomationRunView
  readonly first: boolean
  readonly title: string
  readonly onOpenThread: (threadId: string) => void
  readonly onCancel: (runId: string) => void
}) {
  const trigger = () => TRIGGER_LABELS[props.run.trigger]
  return (
    <View
      testID={`automation-run-${props.run.id}`}
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderTopWidth: props.first ? 0 : 1,
        borderTopColor: token('divider-subtle'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, color: outcomeColor(props.run.outcome) }}>
        {RUN_LABELS[props.run.outcome]}
      </Text>
      {trigger() === null ? null : (
        <View
          style={{
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: token('radius-sm'),
            borderCurve: 'continuous',
            backgroundColor: token('sidebar-accent'),
          }}
        >
          <Text style={{ fontSize: 11, lineHeight: 15, color: token('muted-foreground') }}>{trigger()}</Text>
        </View>
      )}
      {props.run.attention ? (
        <View
          style={{
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: token('radius-sm'),
            borderCurve: 'continuous',
            backgroundColor: `color-mix(in srgb, ${token('warning')} 10%, transparent)`,
          }}
        >
          <Text style={{ fontSize: 11, lineHeight: 15, color: token('warning') }}>需要关注</Text>
        </View>
      ) : null}
      {props.run.threadId === null ? (
        <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>没有关联对话</Text>
      ) : (
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          accessibilityLabel="打开对话"
          onPress={() => {
            const threadId = props.run.threadId
            if (threadId !== null) props.onOpenThread(threadId)
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>打开对话</Text>
        </Button>
      )}
      <View style={{ flex: 1 }} />
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
        {describeMoment(props.run.startedAt)}
      </Text>
      {isTerminal(props.run.outcome) ? null : (
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          accessibilityLabel="停止"
          hoverStyle={{ backgroundColor: token('sidebar-accent') }}
          onPress={() => props.onCancel(props.run.id)}
          style={{
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>停止</Text>
        </Button>
      )}
      {props.run.summary ? (
        <Text style={{ width: '100%', fontSize: 12, lineHeight: 16, color: token('foreground') }}>
          {props.run.summary}
        </Text>
      ) : null}
      {props.run.message ? (
        <Text style={{ width: '100%', fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
          {props.run.message}
        </Text>
      ) : null}
      {props.run.settledAt === null ? null : (
        <Text style={{ width: '100%', fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
          {`结束于 ${formatDateTime(props.run.settledAt)}`}
        </Text>
      )}
    </View>
  )
}

export function AutomationRunEmpty() {
  return (
    <View
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: token('divider'),
        borderRadius: token('radius-xl'),
        borderCurve: 'continuous',
        paddingHorizontal: 24,
        paddingVertical: 112,
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>没有运行记录</Text>
    </View>
  )
}
