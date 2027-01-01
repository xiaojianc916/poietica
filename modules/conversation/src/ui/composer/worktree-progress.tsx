import { errorMessageOf } from '@poietica/foundation'
import {
  branchLabel,
  type MissingSessionWorktree,
  type SessionWorktree,
  type SessionWorktreeCreation,
  type SessionWorktreeFailure,
  type SessionWorktreeRestoration,
  type WorktreeUiState,
} from '@poietica/product-model/worktree'
import { hairline, Icon, StateDot } from '@poietica/ui/controls'
import { signal, Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import { WorktreeNameDialog, type WorktreeRequestResult } from './worktree-name-dialog'

export interface WorktreeProgressActions {
  readonly retry: (fetch: boolean) => void
  readonly stop: () => void
  readonly withdraw: () => void
  readonly rename: (name: string | null) => Promise<WorktreeRequestResult>
  readonly restore: () => Promise<string | undefined>
  readonly leave: () => void
  readonly prefix: () => boolean
  readonly onPrefixChange: (prefixed: boolean) => void
}

export interface WorktreeProgressProps {
  readonly worktree: () => WorktreeUiState | null
  readonly actions: WorktreeProgressActions
}

interface CreationView {
  readonly state: 'running' | 'failed' | 'stopped'
  readonly phase: 'fetch' | 'prepare' | 'checkout'
  readonly branch: string | null
  readonly from: string | null
  readonly fetch: boolean
  readonly message: string | null
  readonly exists: boolean
  readonly held: boolean
}

interface MissingView {
  readonly created: SessionWorktree
  readonly missing: MissingSessionWorktree
  readonly restoration: SessionWorktreeRestoration | null
  readonly waiting: boolean
  readonly namePrefix: string
}

function creationOf(state: WorktreeUiState): CreationView | null {
  const worktree = state.worktree
  if (worktree.creation !== null) {
    const creation: SessionWorktreeCreation = worktree.creation
    return {
      state: 'running',
      phase: creation.phase,
      branch: creation.branch,
      from: creation.from,
      fetch: creation.fetch,
      message: null,
      exists: false,
      held: creation.held,
    }
  }
  if (worktree.waiting !== 'creation') return null
  const failure: SessionWorktreeFailure | null = worktree.failure
  if (failure !== null) {
    return {
      state: 'failed',
      phase: failure.phase,
      branch: failure.branch,
      from: failure.from,
      fetch: failure.fetch,
      message: failure.message,
      exists: failure.exists,
      held: false,
    }
  }
  return {
    state: 'stopped',
    phase: 'prepare',
    branch: null,
    from: worktree.request?.from ?? null,
    fetch: false,
    message: null,
    exists: false,
    held: false,
  }
}

function missingOf(state: WorktreeUiState): MissingView | null {
  const worktree = state.worktree
  if (worktree.missing === null || worktree.created === null) return null
  return {
    created: worktree.created,
    missing: worktree.missing,
    restoration: worktree.restoration,
    waiting: worktree.waiting === 'restoration',
    namePrefix: worktree.namePrefix,
  }
}

type StepState = 'done' | 'running' | 'waiting' | 'failed'

function stepState(
  steps: readonly { readonly phase: 'fetch' | 'prepare' | 'checkout' }[],
  current: 'fetch' | 'prepare' | 'checkout',
  failed: boolean,
  phase: 'fetch' | 'prepare' | 'checkout',
): StepState {
  const at = steps.findIndex((step) => step.phase === current)
  const index = steps.findIndex((step) => step.phase === phase)
  if (index === at) return failed ? 'failed' : 'running'
  return index < at ? 'done' : 'waiting'
}

function StepIcon(props: { readonly state: StepState }) {
  return (
    <View style={{ width: 16, height: 16, alignItems: 'center', justifyContent: 'center' }}>
      {props.state === 'done' ? (
        <Icon name="Check" size={14} color={token('muted-foreground')} />
      ) : props.state === 'running' ? (
        <StateDot state="ongoing" />
      ) : props.state === 'failed' ? (
        <Icon name="X" size={14} color={token('destructive')} />
      ) : (
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: token('radius-full'),
            borderWidth: 1,
            borderColor: token('border'),
          }}
        />
      )}
    </View>
  )
}

function Steps(props: {
  readonly steps: readonly { readonly phase: 'fetch' | 'prepare' | 'checkout'; readonly label: string }[]
  readonly phase: 'fetch' | 'prepare' | 'checkout'
  readonly failed: boolean
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingTop: 6 }}>
      <Each of={props.steps} key={(step) => step.phase}>
        {(step) => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <StepIcon state={stepState(props.steps, props.phase, props.failed, step().phase)} />
            <Text
              style={{
                fontSize: 12,
                lineHeight: 18,
                color:
                  stepState(props.steps, props.phase, props.failed, step().phase) === 'failed'
                    ? token('destructive')
                    : stepState(props.steps, props.phase, props.failed, step().phase) === 'waiting'
                      ? token('cp-ink-subtle')
                      : token('foreground'),
              }}
            >
              {step().label}
            </Text>
          </View>
        )}
      </Each>
    </View>
  )
}

export function WorktreeProgress(props: WorktreeProgressProps) {
  const creation = (): CreationView | null => {
    const state = props.worktree()
    return state === null ? null : creationOf(state)
  }
  const missing = (): MissingView | null => {
    const state = props.worktree()
    return state === null ? null : missingOf(state)
  }
  return (
    <If when={props.worktree() !== null && (creation() !== null || missing() !== null)}>
      <View style={{ marginBottom: 8 }}>
        <If when={creation() !== null}>
          <CreationCard creation={() => creation()!} state={() => props.worktree()!} actions={props.actions} />
        </If>
        <If when={creation() === null && missing() !== null}>
          <MissingCard view={() => missing()!} actions={props.actions} />
        </If>
      </View>
    </If>
  )
}

function creationTitle(view: CreationView): string {
  if (view.state === 'running') return '正在创建工作树'
  return view.state === 'failed' ? '创建工作树失败' : '已停止创建工作树'
}

function creationSteps(
  view: CreationView,
): readonly { readonly phase: 'fetch' | 'prepare' | 'checkout'; readonly label: string }[] {
  const fetch =
    view.fetch && view.from !== null ? [{ phase: 'fetch' as const, label: `获取 ${branchLabel(view.from)}` }] : []
  return [...fetch, { phase: 'prepare' as const, label: '创建分支' }, { phase: 'checkout' as const, label: '检出文件' }]
}

function CreationDetails(props: { readonly view: () => CreationView }) {
  const view = (): CreationView => props.view()
  return (
    <View style={{ gap: 2, paddingTop: 4 }}>
      {view().branch === null ? null : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={{ width: 56, fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle') }}>分支</Text>
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: token('foreground') }}>
            {view().branch ?? ''}
          </Text>
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Text style={{ width: 56, fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle') }}>基于</Text>
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: token('foreground') }}>
          {view().from === null ? '当前 HEAD' : branchLabel(view().from ?? '')}
        </Text>
      </View>
      {view().message === null ? null : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={{ width: 56, fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle') }}>原因</Text>
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: token('destructive') }}>
            {view().message ?? ''}
          </Text>
        </View>
      )}
    </View>
  )
}

function CreationActions(props: {
  readonly view: () => CreationView
  readonly requestName: () => string | null
  readonly actions: WorktreeProgressActions
  readonly onRename: () => void
}) {
  const view = (): CreationView => props.view()
  const failed = (): boolean => view().state === 'failed'
  const renameFirst = (): boolean => failed() && view().exists && props.requestName() !== null
  const fetchFirst = (): boolean => failed() && view().phase === 'fetch'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', paddingTop: 2 }}>
      {view().state === 'running' ? null : (
        <>
          {fetchFirst() ? (
            <Button size="sm" testID="worktree-retry" onPress={() => props.actions.retry(true)}>
              重试
            </Button>
          ) : null}
          {renameFirst() ? (
            <Button size="sm" testID="worktree-rename" onPress={props.onRename}>
              更改名称
            </Button>
          ) : null}
          {!fetchFirst() && !renameFirst() ? (
            <Button size="sm" testID="worktree-retry" onPress={() => props.actions.retry(true)}>
              重试
            </Button>
          ) : null}
          {fetchFirst() ? (
            <Button size="sm" variant="ghost" testID="worktree-use-fetched" onPress={() => props.actions.retry(false)}>
              使用上次获取的版本
            </Button>
          ) : null}
          {renameFirst() ? (
            <Button size="sm" variant="ghost" testID="worktree-retry" onPress={() => props.actions.retry(true)}>
              重试
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" testID="worktree-skip" onPress={props.actions.withdraw}>
            不使用工作树
          </Button>
        </>
      )}
    </View>
  )
}

function CreationCard(props: {
  readonly creation: () => CreationView
  readonly state: () => WorktreeUiState
  readonly actions: WorktreeProgressActions
}) {
  const open = signal(false)
  const renaming = signal(false)
  const view = (): CreationView => props.creation()
  const request = () => props.state().worktree.request
  const running = (): boolean => view().state === 'running'
  return (
    <View
      testID="worktree-creation-card"
      style={{
        borderWidth: hairline(),
        borderColor: token('border'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('surface'),
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="GitBranch" size={14} color={token('muted-foreground')} />
        <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('foreground') }}>{creationTitle(view())}</Text>
        {view().branch === null ? null : (
          <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle'), numberOfLines: 1 }}>
            {view().branch ?? ''}
          </Text>
        )}
      </View>
      {view().state === 'stopped' ? null : (
        <Steps steps={creationSteps(view())} phase={view().phase} failed={view().state === 'failed'} />
      )}
      {open() || view().state === 'failed' ? <CreationDetails view={view} /> : null}
      {running() ? null : (
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle') }}>消息会在工作树建好后发送</Text>
      )}
      {running() ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2 }}>
          <Button
            size="sm"
            variant="ghost"
            testID="worktree-details-toggle"
            onPress={() => open.update((value) => !value)}
          >
            更多详情
          </Button>
          {view().held ? (
            <Button
              size="sm"
              variant="ghost"
              testID="worktree-stop"
              style={{ marginLeft: 'auto' }}
              onPress={props.actions.stop}
            >
              取消
            </Button>
          ) : null}
        </View>
      ) : (
        <CreationActions
          view={view}
          requestName={() => request()?.name ?? null}
          actions={props.actions}
          onRename={() => renaming.set(true)}
        />
      )}
      {renaming() && request()?.name != null ? (
        <WorktreeNameDialog
          mode="retry"
          initial={request()?.name ?? null}
          prefix={props.state().worktree.namePrefix}
          prefixChoice={props.actions.prefix}
          onPrefixChoice={props.actions.onPrefixChange}
          from={request()?.from ?? null}
          named
          submit={(next) => props.actions.rename(next)}
          close={() => renaming.set(false)}
        />
      ) : null}
    </View>
  )
}

function MissingCard(props: { readonly view: () => MissingView; readonly actions: WorktreeProgressActions }) {
  const restoring = signal(false)
  const error = signal<string | null>(null)
  const view = (): MissingView => props.view()
  const phase = (): 'prepare' | 'checkout' | null => view().restoration?.phase ?? (restoring() ? 'prepare' : null)
  const note = (): string => {
    const missing = view().missing
    const branch = view().created.branch
    if (missing.branchExists === null) {
      return `工作树恢复尚未完成，暂时无法确认分支 ${branch} 的状态。请排除恢复错误后重试，或在源工作区继续`
    }
    return missing.branchExists
      ? `可以在原位置恢复分支 ${branch} 的工作树。删除前未提交的修改无法恢复`
      : `分支 ${branch} 也已删除。恢复时会从创建时的提交重建分支，之后的提交和未提交的修改无法恢复`
  }
  const start = (): void => {
    restoring.set(true)
    error.set(null)
    void props.actions
      .restore()
      .then((failure) => {
        restoring.set(false)
        error.set(failure ?? null)
      })
      .catch((failure: unknown) => {
        restoring.set(false)
        error.set(errorMessageOf(failure))
      })
  }
  return (
    <If
      when={phase() !== null}
      else={
        <View
          testID="worktree-missing-card"
          style={{
            borderWidth: hairline(),
            borderColor: token('border'),
            borderRadius: token('radius-lg'),
            borderCurve: 'continuous',
            backgroundColor: token('surface'),
            paddingHorizontal: 12,
            paddingVertical: 10,
            gap: 6,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="CircleAlert" size={14} color={token('destructive')} />
            <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('foreground') }}>工作树不可用</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle'), numberOfLines: 1 }}>
              {view().created.branch}
            </Text>
          </View>
          <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>{note()}</Text>
          {view().waiting ? (
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle') }}>
              恢复工作树或在源工作区继续后，消息会接着发送
            </Text>
          ) : null}
          {error() === null ? null : (
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('destructive') }}>{error() ?? ''}</Text>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2 }}>
            <Button size="sm" testID="worktree-restore" loading={restoring()} onPress={start}>
              恢复工作树
            </Button>
            <Button size="sm" variant="ghost" testID="worktree-leave" onPress={props.actions.leave}>
              在源工作区继续
            </Button>
          </View>
        </View>
      }
    >
      <View
        testID="worktree-restoration-card"
        style={{
          borderWidth: hairline(),
          borderColor: token('border'),
          borderRadius: token('radius-lg'),
          borderCurve: 'continuous',
          backgroundColor: token('surface'),
          paddingHorizontal: 12,
          paddingVertical: 10,
          gap: 6,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="GitBranch" size={14} color={token('muted-foreground')} />
          <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('foreground') }}>正在恢复工作树</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle'), numberOfLines: 1 }}>
            {view().created.branch}
          </Text>
        </View>
        <Steps
          steps={[
            { phase: 'prepare', label: '准备工作树' },
            { phase: 'checkout', label: '检出文件' },
          ]}
          phase={phase() ?? 'prepare'}
          failed={false}
        />
      </View>
    </If>
  )
}
