import { Icon } from '@poietica/design-system'
import type { SessionGoalStatus, SessionGoalView } from '@poietica/feature-composer/ui'
import { effect, linkedSignal, signal, Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import { StatusCapsule, type StatusCapsuleShared } from './status-capsule'

const STATUS_TEXT: Readonly<Record<SessionGoalStatus, string>> = {
  active: '进行中',
  paused: '已暂停',
  blocked: '受阻',
  complete: '已完成',
}

const ERROR_LIFETIME_MS = 4_500

function goalSpan(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${String(hours)}小时`)
  if (minutes > 0) parts.push(`${String(minutes)}分`)
  if (rest > 0 || parts.length === 0) parts.push(`${String(rest)}秒`)
  return parts.join(' ')
}

export interface GoalStatusChipProps {
  readonly shared: StatusCapsuleShared
  readonly goal: () => SessionGoalView | undefined
  readonly onPause: () => Promise<string | null>
  readonly onResume: () => Promise<string | null>
}

export function GoalStatusChip(props: GoalStatusChipProps) {
  return (
    <If when={props.goal()}>
      {(held) => <GoalCapsule shared={props.shared} goal={held} onPause={props.onPause} onResume={props.onResume} />}
    </If>
  )
}

interface GoalCapsuleProps {
  readonly shared: StatusCapsuleShared
  readonly goal: () => SessionGoalView
  readonly onPause: () => Promise<string | null>
  readonly onResume: () => Promise<string | null>
}

function GoalCapsule(props: GoalCapsuleProps) {
  const pending = signal(false)
  const error = signal<string | null>(null)
  const now = linkedSignal(() => {
    props.goal()
    return Date.now()
  })
  let errorTimer: ReturnType<typeof setTimeout> | undefined

  effect(() => {
    const goal = props.goal()
    if (goal.status !== 'active') return undefined
    const timer = setInterval(() => now.set(Date.now()), 1000)
    return () => clearInterval(timer)
  })
  effect(() => () => {
    if (errorTimer !== undefined) clearTimeout(errorTimer)
  })

  const elapsedSeconds = (): number => {
    const goal = props.goal()
    const base = Math.max(0, Math.floor(goal.wallClockMs / 1000))
    if (goal.status !== 'active') return base
    return base + Math.max(0, Math.floor((now() - goal.receivedAt) / 1000))
  }
  const elapsed = (): string => goalSpan(elapsedSeconds())
  const secondary = (): string | undefined => {
    const goal = props.goal()
    if (goal.status === 'complete') return undefined
    return goal.status === 'active' ? elapsed() : STATUS_TEXT[goal.status]
  }

  const fail = (message: string): void => {
    error.set(message)
    if (errorTimer !== undefined) clearTimeout(errorTimer)
    errorTimer = setTimeout(() => {
      errorTimer = undefined
      error.set(null)
    }, ERROR_LIFETIME_MS)
  }
  const run = (kind: 'pause' | 'resume'): void => {
    if (pending()) return
    pending.set(true)
    error.set(null)
    const task = kind === 'pause' ? props.onPause() : props.onResume()
    void task
      .then((failure) => {
        if (failure !== null) fail(failure)
      })
      .catch((cause: unknown) => {
        fail(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => pending.set(false))
  }

  const goalIcon = () => {
    const status = props.goal().status
    return (
      <Icon
        name={status === 'complete' ? 'CircleCheck' : 'Target'}
        size={16}
        color={status === 'complete' ? token('success') : token('cp-timeline-body-ink')}
      />
    )
  }
  const secondaryText = (): string => secondary() ?? ''

  return (
    <StatusCapsule
      shared={props.shared}
      id="goal"
      testID="goal-chip"
      icon={goalIcon}
      label={() => props.goal().objective}
      hasSecondary={() => secondary() !== undefined}
      secondary={() => <Text style={goalSecondaryStyle()}>{secondaryText()}</Text>}
      popup={() => (
        <GoalCard
          goal={props.goal}
          elapsed={elapsed}
          pending={pending}
          error={error}
          onPause={() => run('pause')}
          onResume={() => run('resume')}
        />
      )}
    />
  )
}

function goalSecondaryStyle(): {
  fontSize: number
  lineHeight: number
  fontVariant: 'tabular-nums'
  color: string
} {
  return {
    fontSize: 12,
    lineHeight: 14 * 1.625,
    fontVariant: 'tabular-nums',
    color: token('cp-ink-subtle'),
  }
}

function GoalCard(props: {
  readonly goal: () => SessionGoalView
  readonly elapsed: () => string
  readonly pending: () => boolean
  readonly error: () => string | null
  readonly onPause: () => void
  readonly onResume: () => void
}) {
  const status = (): SessionGoalStatus => props.goal().status
  return (
    <View testID="goal-card" style={{ width: '100%', minWidth: 0, backgroundColor: token('menu') }}>
      <Text
        testID="goal-card-objective"
        style={{
          paddingTop: 8,
          paddingHorizontal: 8,
          fontSize: 14,
          lineHeight: 21,
          color: token('cp-timeline-body-ink'),
        }}
      >
        {props.goal().objective}
      </Text>
      <View
        style={{
          boxSizing: 'border-box',
          minHeight: 32,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingHorizontal: 8,
          paddingVertical: 8,
        }}
      >
        <Text
          testID="goal-card-elapsed"
          style={{
            fontSize: 12,
            lineHeight: 16.8,
            fontVariant: 'tabular-nums',
            color: token('cp-ink-subtle'),
          }}
        >
          已运行 {props.elapsed()}
        </Text>
        <If when={status() === 'active'}>
          <GoalActionButton disabled={props.pending()} kind="pause" onPress={props.onPause} />
        </If>
        <If when={status() === 'paused'}>
          <GoalActionButton disabled={props.pending()} kind="resume" onPress={props.onResume} />
        </If>
        <If when={status() === 'complete'}>
          <Icon name="CircleCheck" size={16} color={token('success')} />
        </If>
      </View>
      <If when={props.error() !== null}>
        <Text
          testID="goal-card-error"
          accessibilityLiveRegion="assertive"
          style={{
            paddingHorizontal: 8,
            paddingBottom: 8,
            fontSize: 12,
            lineHeight: 16.8,
            color: token('cp-goal-bar-error'),
          }}
        >
          {props.error() ?? ''}
        </Text>
      </If>
    </View>
  )
}

function GoalActionButton(props: {
  readonly kind: 'pause' | 'resume'
  readonly disabled: boolean
  readonly onPress: () => void
}) {
  const label = (): string => (props.kind === 'pause' ? '暂停' : '继续')
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={`goal-action-${props.kind}`}
      focusable={!props.disabled}
      accessibilityLabel={label()}
      accessibilityState={{ disabled: props.disabled }}
      hoverStyle={props.disabled ? undefined : { backgroundColor: token('cp-hover') }}
      onPress={() => {
        if (!props.disabled) props.onPress()
      }}
      style={{
        height: 24,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        paddingHorizontal: 8,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        opacity: props.disabled ? 0.5 : 1,
      }}
    >
      <Icon name={props.kind === 'pause' ? 'Pause' : 'Play'} size={14} color={token('cp-timeline-body-ink')} />
      <Text style={{ fontSize: 14, lineHeight: 14, color: token('cp-timeline-body-ink') }}>{label()}</Text>
    </Button>
  )
}
