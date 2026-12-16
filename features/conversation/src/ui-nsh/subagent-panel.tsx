import { AgentFace, agentColor, color, hairline, Icon, points, shadow } from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'
import { Input } from 'nsh/base'
import { ThreadView } from './thread-view'
import { faceStatusOf } from './timeline/delegate'
import type { TaskState } from './timeline/model'
import type { ThreadSession } from './timeline/thread-session'

/*
 * 右坞子代理通道（照 `features/conversation/src/ui/timeline/view/delegate-channel-view.tsx` 与
 * delegate-channel-view.css + auxiliary-composer.css）：
 * 标题条（14px 瓦片脸 + 标题 + 状态 + 运行中的两段确认停止钮）→ 嵌入式的同一套时间线 →
 * 失败/结束提示 → 运行中才出现的引导药丸（引导这个子代理读到下一步之前）。
 *
 * 标题条的线与停止钮的框是产品指定的两档深灰，深浅两套主题同值（与旧 CSS 的私有变量同一条注释）。
 */

const HEADER_RULE = '#333333'
const STOP_FRAME = '#4c4c4c'
const STOP_CONFIRM_MS = 3000

const STATUS_LABEL: Readonly<Record<TaskState, string>> = {
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  timed_out: '已超时',
  killed: '已停止',
  lost: '已中断',
}

export interface SubagentPanelProps {
  readonly agentId: string
  readonly title: () => string
  /** 类型名（右坞标签与时间线派发行同一个 key）：脸的机身色与身份名。 */
  readonly type: () => string
  readonly status: () => TaskState | undefined
  /** 子代理自己的时间线会话（按 thread#agent 订阅，生命周期事件也走这条）。 */
  readonly session: () => ThreadSession | null
  readonly onSteer: (agentId: string, text: string) => Promise<void>
  readonly onCancel: (agentId: string) => Promise<boolean>
}

export function SubagentPanel(props: SubagentPanelProps) {
  const draft = signal('')
  const busy = signal<'steer' | 'cancel' | null>(null)
  const notice = signal<string | null>(null)
  const disposed = signal(false)

  effect(() => () => disposed.set(true))

  const failureText = (cause: unknown): string =>
    cause instanceof Error && cause.message !== '' ? cause.message : String(cause)

  const steer = (): void => {
    const text = draft().trim()
    if (text === '' || busy() !== null) return
    busy.set('steer')
    notice.set(null)
    void props
      .onSteer(props.agentId, text)
      .then(() => {
        if (disposed()) return
        draft.set('')
      })
      .catch((cause: unknown) => {
        if (disposed()) return
        notice.set(failureText(cause))
      })
      .finally(() => {
        if (!disposed()) busy.set(null)
      })
  }

  const cancel = (): void => {
    if (busy() !== null) return
    busy.set('cancel')
    notice.set(null)
    void props
      .onCancel(props.agentId)
      .then((cancelled) => {
        if (disposed()) return
        if (!cancelled) notice.set('这个子代理已经结束了')
      })
      .catch((cause: unknown) => {
        if (disposed()) return
        notice.set(failureText(cause))
      })
      .finally(() => {
        if (!disposed()) busy.set(null)
      })
  }

  const running = (): boolean => props.status() === 'running'
  const title = (): string => {
    const held = props.title()
    return held === '' ? props.agentId : held
  }
  const session = (): ThreadSession | null => props.session()

  return (
    <View testID={`subagent-panel-${props.agentId}`} style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View
        testID={`subagent-header-${props.agentId}`}
        style={{
          flexShrink: 0,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingTop: 8,
          paddingBottom: 8,
          paddingHorizontal: 12,
          borderBottomWidth: hairline(),
          borderBottomColor: HEADER_RULE,
        }}
      >
        <AgentFace
          name={props.type()}
          color={props.type() === '' ? color('cp-ink-subtle') : agentColor(props.type())}
          status={faceStatusOf(props.status())}
          showCompletionMark={props.status() === 'completed'}
          size={14}
          testID={`subagent-face-${props.agentId}`}
        />
        <Text
          testID={`subagent-title-${props.agentId}`}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 18,
            numberOfLines: 1,
            color: color('cp-ink'),
          }}
        >
          {title()}
        </Text>
        {props.status() === undefined ? null : (
          <Text
            testID={`subagent-status-${props.agentId}`}
            style={{ flexShrink: 0, fontSize: 12, lineHeight: 16, color: color('cp-ink-subtle') }}
          >
            {STATUS_LABEL[props.status() ?? 'running']}
          </Text>
        )}
        {running() ? (
          <ConfirmStopButton
            agentId={props.agentId}
            disabled={busy() !== null}
            onConfirm={() => {
              cancel()
            }}
          />
        ) : null}
      </View>

      <View
        testID={`subagent-body-${props.agentId}`}
        style={{ position: 'relative', flex: 1, minHeight: 0, flexDirection: 'column' }}
      >
        <ThreadView session={session()} title={title()} workspaceName={null} error={null} embedded />
      </View>

      {notice() === null ? null : (
        <Text
          testID={`subagent-notice-${props.agentId}`}
          style={{
            flexShrink: 0,
            paddingTop: 6,
            paddingBottom: 6,
            paddingHorizontal: 12,
            fontSize: 12,
            lineHeight: 17,
            color: color('cp-diff-removed-text'),
          }}
        >
          {notice() ?? ''}
        </Text>
      )}

      {running() ? (
        <View
          testID={`subagent-steer-dock-${props.agentId}`}
          style={{ flexShrink: 0, paddingHorizontal: 10, paddingBottom: 10 }}
        >
          <View
            style={{
              height: points('cp-control-sm') + points('cp-pad-mid') * 2,
              flexDirection: 'row',
              alignItems: 'center',
              gap: points('cp-control-gap'),
              paddingLeft: points('cp-inset') * 2,
              paddingRight: points('cp-inset'),
              borderWidth: hairline(),
              borderColor: color('cp-edge'),
              borderRadius: 999,
              backgroundColor: color('cp-surface'),
              boxShadow: shadow('sm'),
            }}
          >
            <Input
              testID={`subagent-steer-field-${props.agentId}`}
              accessibilityLabel="引导这个子代理"
              value={draft()}
              placeholder="引导这个子代理（它在下一步之前读到）..."
              disabled={busy() === 'cancel'}
              onChange={(event) => draft.set(event.value)}
              onSubmit={() => {
                if (busy() === null && draft().trim() !== '') steer()
              }}
              style={{
                flex: 1,
                minWidth: 56,
                borderWidth: 0,
                backgroundColor: 'transparent',
                fontSize: 14,
                lineHeight: 20,
                color: color('cp-ink'),
                placeholderColor: color('cp-placeholder'),
                caretColor: color('cp-ink'),
              }}
            />
            <View
              testID={`subagent-steer-submit-${props.agentId}`}
              role="button"
              accessibilityLabel="发送引导"
              onPress={() => steer()}
              hoverStyle={{ backgroundColor: color('cp-accent-hover') }}
              style={{
                width: points('cp-control-sm'),
                height: points('cp-control-sm'),
                flexShrink: 0,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor:
                  busy() !== null || draft().trim() === '' ? color('cp-accent-idle') : color('cp-accent'),
              }}
            >
              <Icon name="ArrowUp" color={color('cp-accent-foreground')} size={14} />
            </View>
          </View>
        </View>
      ) : null}
    </View>
  )
}

/* 两下才生效的停止键：第一下把「停止」换成红色的「确认停止」，3 秒没点第二下就自己退回。 */
function ConfirmStopButton(props: {
  readonly agentId: string
  readonly disabled: boolean
  readonly onConfirm: () => void
}) {
  const armed = signal(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  effect(() => () => clearTimer())

  const disarm = (): void => {
    clearTimer()
    armed.set(false)
  }
  const press = (): void => {
    if (props.disabled) return
    if (armed()) {
      disarm()
      props.onConfirm()
      return
    }
    armed.set(true)
    clearTimer()
    timer = setTimeout(() => {
      timer = undefined
      armed.set(false)
    }, STOP_CONFIRM_MS)
  }

  const label = (): string => (armed() ? '确认停止' : '停止')
  const accent = (): string => (armed() ? color('cp-diff-removed-text') : color('cp-ink'))
  const frame = (): string => (armed() ? color('cp-diff-removed-text') : STOP_FRAME)

  return (
    <View
      testID={`subagent-stop-${props.agentId}`}
      role="button"
      accessibilityLabel={armed() ? '再点一次确认停止这个子代理' : '停止这个子代理'}
      accessibilityState={{ disabled: props.disabled }}
      onPress={press}
      onBlur={disarm}
      hoverStyle={{
        backgroundColor: armed()
          ? `color-mix(in oklab, ${color('cp-diff-removed-text')} 12%, transparent)`
          : color('cp-hover'),
      }}
      style={{
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingTop: 4,
        paddingBottom: 4,
        paddingHorizontal: 8,
        borderWidth: hairline(),
        borderColor: frame(),
        borderRadius: 6,
        opacity: props.disabled ? 0.5 : 1,
      }}
    >
      <Icon name="Square" color={accent()} size={14} />
      <Text style={{ fontSize: 12, lineHeight: 16, color: accent() }}>{label()}</Text>
    </View>
  )
}
