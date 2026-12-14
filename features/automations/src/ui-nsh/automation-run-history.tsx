import { color } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'
import {
  type AutomationRunView,
  describeMoment,
  formatDateTime,
  isTerminal,
  RUN_LABELS,
  TRIGGER_LABELS,
} from './automation-view'

/*
 * 运行历史：照 `ui/automation-run-history.tsx`。
 *
 *   空态   16 圆角、1px 线、上下 112 内边距、居中一句 12 号次要字
 *   列表   12 圆角、1px 线、background 底、行间一条分隔线
 *   行     4/16 内边距、12 号字、可换行、间距 12：结论 → 触发标记 → 需要关注 → 打开对话 → 相对时间 → 停止
 *
 * `runs` 是取值函数：组件只跑一次，把数组当 props 传进来会冻在首帧（空态永远不会变成列表）。
 */

export interface AutomationRunHistoryProps {
  readonly runs: () => readonly AutomationRunView[]
  readonly title: () => string
  readonly onOpenThread: (threadId: string) => void
  readonly onCancel: (runId: string) => void
}

function outcomeColor(outcome: AutomationRunView['outcome']): string {
  if (outcome === 'failed') return color('destructive')
  if (outcome === 'skipped' || outcome === 'cancelled') return color('muted-foreground')
  return color('foreground')
}

export function AutomationRunHistory(props: AutomationRunHistoryProps) {
  return (
    <If when={props.runs().length > 0} else={<AutomationRunEmpty />}>
      {() => (
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
            这里只显示保留的最近运行记录；对话正文单独保留。
          </Text>
          <View
            style={{
              borderWidth: 1,
              borderColor: color('divider'),
              borderRadius: 12,
              backgroundColor: color('background'),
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
  /** 第一行不画分隔线（原版 `divide-y` 只画在行之间）。 */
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
        borderTopColor: color('divider-subtle'),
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
            borderRadius: 4,
            backgroundColor: color('sidebar-accent'),
          }}
        >
          <Text style={{ fontSize: 11, lineHeight: 15, color: color('muted-foreground') }}>{trigger()}</Text>
        </View>
      )}
      {props.run.attention ? (
        <View
          style={{
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: 4,
            backgroundColor: `color-mix(in srgb, ${color('warning')} 10%, transparent)`,
          }}
        >
          <Text style={{ fontSize: 11, lineHeight: 15, color: color('warning') }}>需要关注</Text>
        </View>
      ) : null}
      {props.run.threadId === null ? (
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>没有关联对话</Text>
      ) : (
        <View
          role="button"
          accessibilityLabel="打开对话"
          onPress={() => {
            const threadId = props.run.threadId
            if (threadId !== null) props.onOpenThread(threadId)
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>打开对话</Text>
        </View>
      )}
      <View style={{ flex: 1 }} />
      <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
        {describeMoment(props.run.startedAt)}
      </Text>
      {isTerminal(props.run.outcome) ? null : (
        <View
          role="button"
          accessibilityLabel="停止"
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          onPress={() => props.onCancel(props.run.id)}
          style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 4 }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>停止</Text>
        </View>
      )}
      {props.run.summary ? (
        <Text style={{ width: '100%', fontSize: 12, lineHeight: 16, color: color('foreground') }}>
          {props.run.summary}
        </Text>
      ) : null}
      {props.run.message ? (
        <Text style={{ width: '100%', fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
          {props.run.message}
        </Text>
      ) : null}
      {props.run.settledAt === null ? null : (
        <Text style={{ width: '100%', fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
          {`结束于 ${formatDateTime(props.run.settledAt)}`}
        </Text>
      )}
    </View>
  )
}

/** 历史空态（原版是一张高 224 的空卡）。 */
export function AutomationRunEmpty() {
  return (
    <View
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: color('divider'),
        borderRadius: 16,
        paddingHorizontal: 24,
        paddingVertical: 112,
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>没有运行记录</Text>
    </View>
  )
}
