import { AgentFace, agentColor, hairline, Icon, TextField } from '@poietica/ui/controls'
import { effect, reduceMotion, signal, Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import { ThreadView } from './thread-view'
import { faceStatusOf } from './timeline/delegate'
import type { TaskState } from './timeline/model'
import type { ThreadSession } from './timeline/thread-session'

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
  readonly type: () => string
  readonly status: () => TaskState | undefined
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
  const steerActive = (): boolean => busy() === null && draft().trim() !== ''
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
          borderBottomColor: token('header-rule'),
        }}
      >
        <AgentFace
          name={props.type()}
          color={props.type() === '' ? token('cp-ink-subtle') : agentColor(props.type())}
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
            color: token('foreground'),
          }}
        >
          {title()}
        </Text>
        {props.status() === undefined ? null : (
          <Text
            testID={`subagent-status-${props.agentId}`}
            style={{ flexShrink: 0, fontSize: 12, lineHeight: 16, color: token('cp-ink-subtle') }}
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
            color: token('cp-diff-removed-text'),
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
            class="shadow-sm dark:shadow-sm-dark"
            style={{
              height: token('cp-control-sm') + token('cp-pad-mid') * 2,
              flexDirection: 'row',
              alignItems: 'center',
              gap: token('cp-control-gap'),
              paddingLeft: token('cp-inset') * 2,
              paddingRight: token('cp-inset'),
              borderWidth: hairline(),
              borderColor: token('cp-edge'),
              borderRadius: token('radius-full'),
              borderCurve: 'circular',
              backgroundColor: token('surface'),
            }}
          >
            <TextField
              variant="bare"
              testID={`subagent-steer-field-${props.agentId}`}
              accessibilityLabel="引导这个子代理"
              value={draft()}
              placeholder="引导这个子代理（它在下一步之前读到）"
              disabled={busy() === 'cancel'}
              onChange={({ value }) => draft.set(value)}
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
                color: token('foreground'),
                placeholderColor: token('cp-placeholder'),
                caretColor: token('foreground'),
              }}
            />
            <Button
              variant="ghost"
              class="h-auto justify-start p-0 font-normal"
              testID={`subagent-steer-submit-${props.agentId}`}
              accessibilityLabel="发送引导"
              onPress={() => steer()}
              hoverStyle={{ backgroundColor: token('cp-accent-hover') }}
              style={{
                width: token('cp-control-sm'),
                height: token('cp-control-sm'),
                flexShrink: 0,
                borderRadius: token('radius-full'),
                borderCurve: 'circular',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: steerActive() ? token('primary') : token('cp-accent-idle'),
              }}
            >
              <View
                style={{
                  opacity: steerActive() ? 1 : 0.5,
                  transitionProperty: 'opacity',
                  transitionDuration: reduceMotion() ? 0 : 140,
                  transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
                }}
              >
                <Icon name="ArrowUp" color={token('primary-foreground')} size={14} />
              </View>
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  )
}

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
  const accent = (): string => (armed() ? token('cp-diff-removed-text') : token('foreground'))
  const frame = (): string => (armed() ? token('cp-diff-removed-text') : token('control-frame-strong'))

  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={`subagent-stop-${props.agentId}`}
      accessibilityLabel={armed() ? '再点一次确认停止这个子代理' : '停止这个子代理'}
      accessibilityState={{ disabled: props.disabled }}
      onPress={press}
      onFocusOut={disarm}
      hoverStyle={{
        backgroundColor: armed()
          ? `color-mix(in oklab, ${token('cp-diff-removed-text')} 12%, transparent)`
          : token('cp-hover'),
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
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        opacity: props.disabled ? 0.5 : 1,
      }}
    >
      <Icon name="Square" color={accent()} size={14} />
      <Text style={{ fontSize: 12, lineHeight: 16, color: accent() }}>{label()}</Text>
    </Button>
  )
}
