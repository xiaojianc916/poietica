import {
  Composer,
  type ControlsPayload,
  PermissionPicker,
  permissionControlOf,
  postureOfControl,
  type SessionConfigControl,
  sessionConfigControlsOf,
  sessionControlRows,
} from '@poietica/conversation/ui/composer'
import { errorMessageOf } from '@poietica/foundation'
import { Icon, Segmented, TextField } from '@poietica/ui/controls'
import { effect, type JSX, Scroll, type Signal, signal, Text, token, View } from 'nsh'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Switch,
} from 'nsh-ui'
import { AutomationRunHistory } from './automation-run-history'
import { AutomationScheduleField } from './automation-schedule-field'
import {
  type AutomationDraftView,
  type AutomationView,
  blankDraftOf,
  draftOf,
  formatDateTime,
  hasPlan,
  isDraftDirty,
  parseTimeoutSeconds,
  type ScheduleView,
  timeoutNoteOf,
} from './automation-view'
import type { AutomationsSession } from './automations-session'

export type { AutomationDraftView, AutomationRunView, AutomationView, ScheduleView } from './automation-view'

const EDITOR_VIEWS = [
  { value: 'settings', label: '设置' },
  { value: 'runs', label: '历史' },
] as const

type EditorView = (typeof EDITOR_VIEWS)[number]['value']

const THREAD_OPTIONS = [
  { value: 'new', label: '每次新开对话' },
  { value: 'continue', label: '续用同一条对话' },
] as const

const NOTIFY_OPTIONS = [
  { value: 'attention', label: '需要关注时' },
  { value: 'always', label: '每次' },
  { value: 'never', label: '从不' },
] as const

const THREAD_HELP: Readonly<Record<'new' | 'continue', string>> = {
  new: '每次运行新建对话。',
  continue: '续用同一对话并保留上下文；正忙时跳过。',
}

const NOTIFY_HELP: Readonly<Record<'attention' | 'always' | 'never', string>> = {
  attention: '失败、等待批准、超时或需关注时通知。',
  always: '每次运行结束都通知。',
  never: '不通知，只记录历史。',
}

const FORM_GAP = 28

export interface AutomationEditorProps {
  readonly automationId: string
  readonly session: AutomationsSession
  readonly workspaces: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId: string | null
  readonly pendingDraft: AutomationDraftView | null
  readonly onBack: () => void
  readonly onOpenThread: (threadId: string) => void
  readonly onAddWorkspace: () => void
}

export function AutomationEditor(props: AutomationEditorProps) {
  const automation = (): AutomationView | null =>
    props.automationId === 'new' ? null : props.session.automation(props.automationId)

  const blank = blankDraftOf(props.activeWorkspaceId)
  const baseline = automation() === null ? null : draftOf(automation() as AutomationView)
  const start: AutomationDraftView = props.pendingDraft ?? baseline ?? blank

  const title = signal(start.title)
  const prompt = signal(start.prompt)
  const schedule = signal<ScheduleView>(start.schedule)
  const posture = signal(start.posture)
  const model = signal(start.model)
  const thinking = signal<string | null>(start.thinking)
  const threadMode = signal(start.threadMode)
  const notify = signal(start.notify)
  const catchUp = signal(start.catchUp)
  const timeoutText = signal(String(start.timeoutSeconds))
  const workspaceId = signal(start.workspaceId)
  const enabled = signal(automation()?.enabled ?? true)
  const view = signal<EditorView>('settings')
  const saving = signal(false)
  const localError = signal<string | null>(null)
  const confirmingDelete = signal(false)
  const confirmingBack = signal(false)
  const preview = signal<{ readonly times: readonly number[]; readonly problem: string | null } | null>(null)
  const previewError = signal<string | null>(null)
  const choices = signal<readonly SessionConfigControl[]>([])

  const next = (): AutomationDraftView => ({
    title: title().trim(),
    prompt: prompt().trim(),
    schedule: schedule(),
    workspaceId: workspaceId(),
    posture: posture(),
    model: model(),
    thinking: thinking(),
    threadMode: threadMode(),
    threadId: threadMode() === 'new' ? null : (baseline?.threadId ?? null),
    notify: notify(),
    catchUp: catchUp(),
    timeoutSeconds: parseTimeoutSeconds(timeoutText()) ?? start.timeoutSeconds,
  })

  const dirty = () => isDraftDirty(next(), baseline, blank)
  const ready = () =>
    title().trim() !== '' &&
    prompt().trim() !== '' &&
    props.workspaces.some((workspace) => workspace.id === workspaceId()) &&
    parseTimeoutSeconds(timeoutText()) !== null &&
    preview() !== null &&
    preview()?.problem === null
  const hasSchedule = () => hasPlan(schedule())

  effect(() => {
    const current = schedule()
    const key = scheduleKey(current)
    const timer = setTimeout(() => {
      void props.session.preview(current, 5).then(
        (result) => {
          if (scheduleKey(schedule()) !== key) return
          preview.set(result)
          previewError.set(null)
        },
        (error: unknown) => {
          if (scheduleKey(schedule()) !== key) return
          preview.set(null)
          previewError.set(errorMessageOf(error))
        },
      )
    }, 300)
    return () => clearTimeout(timer)
  })

  effect(() => {
    const picked = model()
    void props.session
      .draftControls(null)
      .then((base) => props.session.draftControls(picked).then((forModel) => [base, forModel] as const))
      .then(([base, forModel]) => {
        const held = (forModel ?? base) as ControlsPayload
        const merged: ControlsPayload = {
          ...held,
          model: (base as ControlsPayload).model,
        }
        choices.set(sessionConfigControlsOf(merged))
      })
      .catch(() => choices.set([]))
  })

  const save = (): void => {
    if (!ready() || !dirty() || saving()) return
    saving.set(true)
    localError.set(null)
    const draft = next()
    const target = automation()
    const receipt = target === null ? props.session.create(draft) : props.session.update(target.id, draft, enabled())
    void receipt
      .then((ok) => {
        if (ok) props.onBack()
      })
      .finally(() => saving.set(false))
  }

  const requestBack = (): void => {
    if (dirty()) confirmingBack.set(true)
    else props.onBack()
  }

  const blocked = () => !ready() || !dirty() || saving()

  return (
    <View testID="automation-editor" style={{ flex: 1, minHeight: 0, backgroundColor: token('background') }}>
      <Breadcrumb
        title={automation() === null ? '新建任务' : (automation()?.title ?? '')}
        saving={saving()}
        onBack={requestBack}
      />
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ width: '100%', maxWidth: 768, alignSelf: 'center', paddingHorizontal: 32, paddingBottom: 64 }}>
          <Text style={{ marginTop: 24, fontSize: 24, lineHeight: 32, fontWeight: '600', color: token('foreground') }}>
            {automation() === null ? '新建定时任务' : '编辑定时任务'}
          </Text>
          <Text style={{ marginTop: 8, fontSize: 12, lineHeight: 20, color: token('muted-foreground') }}>
            配置任务的执行时间、指令和运行方式。
          </Text>

          <View style={{ marginTop: 24, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Segmented
              testID="automation-editor-view"
              value={view()}
              options={EDITOR_VIEWS}
              itemTestID={(value) => `automation-editor-view-${value}`}
              onChange={({ value }) => view.set(value)}
            />
            <View style={{ flex: 1 }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {automation() === null ? (
                <Button
                  testID="automation-create"
                  variant="default"
                  size="sm"
                  class="bg-foreground text-background hover:bg-foreground active:bg-foreground"
                  disabled={blocked()}
                  onPress={save}
                >
                  {saving() ? '保存中…' : '创建定时任务'}
                </Button>
              ) : (
                <EditActions
                  automation={automation() as AutomationView}
                  enabled={enabled()}
                  hasSchedule={hasSchedule()}
                  blocked={blocked()}
                  saving={saving()}
                  onDelete={() => confirmingDelete.set(true)}
                  onSave={save}
                  onToggleEnabled={(value) => enabled.set(value)}
                  session={props.session}
                />
              )}
            </View>
          </View>

          <View style={{ marginTop: 32 }}>
            <EditorAlerts
              dispatch={automation() === null ? null : dispatchAlertOf(automation() as AutomationView)}
              issue={automation()?.issue ?? null}
              message={localError() ?? props.session.error()}
            />

            {view() === 'settings' ? (
              <SettingsForm
                automation={automation}
                title={title}
                prompt={prompt}
                schedule={schedule}
                posture={posture}
                model={model}
                thinking={thinking}
                enabled={enabled}
                preview={preview}
                previewError={previewError}
                choices={choices}
                hasSchedule={hasSchedule}
                baselineThreadId={() => baseline?.threadId ?? null}
                threadMode={threadMode}
                notify={notify}
                catchUp={catchUp}
                timeoutText={timeoutText}
                workspaceId={workspaceId}
                workspaces={props.workspaces}
                session={props.session}
                onAddWorkspace={props.onAddWorkspace}
                onOpenThread={props.onOpenThread}
              />
            ) : (
              <AutomationRunHistory
                runs={() => (automation() === null ? [] : props.session.runsOf((automation() as AutomationView).id))}
                title={() => automation()?.title ?? title()}
                onCancel={(runId) => void props.session.cancel(runId)}
                onOpenThread={props.onOpenThread}
              />
            )}
          </View>
        </View>
      </Scroll>

      <ConfirmDialog
        testID="automation-delete-dialog"
        open={confirmingDelete()}
        title="删除这条定时任务？"
        description="删除任务定义与保留的运行索引；已有对话内容仍然保留。活动运行必须先结束。"
        confirmLabel="删除"
        destructive
        onClose={() => confirmingDelete.set(false)}
        onConfirm={() => {
          const target = automation()
          confirmingDelete.set(false)
          if (target === null) return
          void props.session.remove(target.id).then((removed) => {
            if (removed) props.onBack()
          })
        }}
      />

      <ConfirmDialog
        testID="automation-discard-dialog"
        open={confirmingBack()}
        title="放弃未保存的草稿？"
        description="尚未保存的字段不会写入任务。"
        confirmLabel="放弃草稿"
        destructive
        onClose={() => confirmingBack.set(false)}
        onConfirm={() => {
          confirmingBack.set(false)
          props.onBack()
        }}
      />
    </View>
  )
}

function scheduleKey(schedule: ScheduleView): string {
  return `${schedule.cron ?? ''}|${String(schedule.at ?? '')}|${schedule.rule == null ? '' : JSON.stringify(schedule.rule)}`
}

function SettingsForm(props: {
  readonly automation: () => AutomationView | null
  readonly title: Signal<string>
  readonly prompt: Signal<string>
  readonly schedule: Signal<ScheduleView>
  readonly posture: Signal<AutomationDraftView['posture']>
  readonly model: Signal<AutomationDraftView['model']>
  readonly thinking: Signal<string | null>
  readonly enabled: Signal<boolean>
  readonly preview: Signal<{ readonly times: readonly number[]; readonly problem: string | null } | null>
  readonly previewError: Signal<string | null>
  readonly choices: Signal<readonly SessionConfigControl[]>
  readonly hasSchedule: () => boolean
  readonly baselineThreadId: () => string | null
  readonly threadMode: Signal<'new' | 'continue'>
  readonly notify: Signal<'attention' | 'always' | 'never'>
  readonly catchUp: Signal<boolean>
  readonly timeoutText: Signal<string>
  readonly workspaceId: Signal<string>
  readonly workspaces: readonly { readonly id: string; readonly name: string }[]
  readonly session: AutomationsSession
  readonly onAddWorkspace: () => void
  readonly onOpenThread: (threadId: string) => void
}) {
  return (
    <View style={{ gap: FORM_GAP }}>
      {props.automation() === null ? null : (
        <Field label="状态">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <StatusBadge enabled={props.enabled()} />
            {props.hasSchedule() ? (
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
                <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>启用周期任务</Text>
                <Switch
                  testID="automation-enabled"
                  size="md"
                  checked={props.enabled()}
                  accessibilityLabel="启用周期任务"
                  onChange={({ checked }) => props.enabled.set(checked)}
                />
              </View>
            ) : null}
          </View>
        </Field>
      )}

      <Field label="任务标题">
        <TextField
          testID="automation-title"
          value={props.title()}
          placeholder="未命名定时任务"
          onChange={({ value }) => props.title.set(value)}
          style={{
            height: 44,
            minHeight: 44,
            paddingHorizontal: 16,
            fontSize: 14,
            lineHeight: 20,
            borderWidth: 1,
            borderColor: token('divider'),
            borderRadius: token('radius-lg'),
            borderCurve: 'continuous',
            backgroundColor: token('popover'),
          }}
        />
      </Field>

      <Field aside={props.hasSchedule() ? statusText(props.preview(), props.previewError()) : undefined} label="调度">
        <AutomationScheduleField
          schedule={() => props.schedule()}
          preview={() => props.preview()}
          error={() => props.previewError()}
          onChange={(value) => props.schedule.set({ ...value, timeZone: props.schedule().timeZone })}
        />
      </Field>

      <Field label="指令">
        <Composer
          workspaceName={workspaceLabelOf(props.workspaceId(), props.workspaces)}
          workspaces={props.workspaces}
          activeWorkspaceId={props.workspaceId() === '' ? null : props.workspaceId()}
          draft={props.prompt()}
          threadId={null}
          onDraftChange={(text) => props.prompt.set(text)}
          placeholder="到期时发给 agent 的指令"
          addHidden
          gaugeHidden
          submitHidden
          controls={() => sessionControlRows(props.choices())}
          controlsPending={() => false}
          onSelectControl={(controlId, value) => {
            if (controlId === 'model') {
              const [provider, id] = value.split('/')
              props.model.set(provider === undefined || id === undefined ? null : { provider, id })
              props.thinking.set(null)
              return
            }
            if (controlId === 'thought') props.thinking.set(value)
          }}
          leading={
            <PermissionPicker
              controls={() => [permissionControlOf(props.posture())]}
              pending={() => false}
              onSelect={(_controlId, value) => {
                const next = postureOfControl(value)
                if (next !== undefined) props.posture.set(next)
              }}
            />
          }
          onSelectWorkspace={(id) => props.workspaceId.set(id)}
          onAddWorkspace={props.onAddWorkspace}
        />
      </Field>

      <RunOptionsField
        catchUp={() => props.catchUp()}
        hasSchedule={() => props.hasSchedule()}
        notify={() => props.notify()}
        timeoutText={() => props.timeoutText()}
        threadId={props.baselineThreadId}
        threadMode={() => props.threadMode()}
        onCatchUpChange={(value) => props.catchUp.set(value)}
        onNotifyChange={(value) => props.notify.set(value)}
        onTimeoutTextChange={(value) => props.timeoutText.set(value)}
        onThreadModeChange={(value) => props.threadMode.set(value)}
        onOpenThread={props.onOpenThread}
      />
    </View>
  )
}

function workspaceLabelOf(
  workspaceId: string,
  choices: readonly { readonly id: string; readonly name: string }[],
): string | null {
  return choices.find((choice) => choice.id === workspaceId)?.name ?? null
}

function statusText(
  preview: { readonly times: readonly number[]; readonly problem: string | null } | null,
  error: string | null,
): string {
  if (error !== null) return error
  if (preview === null) return '正在由原生调度器校验…'
  const next = preview.times[0]
  if (next === undefined) return '没有下一次运行'
  return `下一次：${formatDateTime(next)}`
}

function dispatchAlertOf(automation: AutomationView): string | null {
  if (automation.dispatchStatus !== 'failed_to_dispatch') return null
  const reason = automation.lastError ?? '派发失败'
  if (automation.retryAt === null) return `派发失败：${reason}`
  return `上次派发未送达：${reason}。将在 ${formatDateTime(automation.retryAt)} 自动重试`
}

function EditorAlerts(props: {
  readonly message: string | null
  readonly dispatch: string | null
  readonly issue: string | null
}) {
  return (
    <>
      {props.message === null ? null : (
        <Text style={{ marginBottom: 16, fontSize: 14, lineHeight: 20, color: token('destructive') }}>
          {props.message}
        </Text>
      )}
      {props.dispatch === null ? null : (
        <Text style={{ marginBottom: 16, fontSize: 14, lineHeight: 20, color: token('destructive') }}>
          {props.dispatch}
        </Text>
      )}
      {props.issue === null ? null : (
        <Text style={{ marginBottom: 16, fontSize: 14, lineHeight: 20, color: token('destructive') }}>
          {props.issue}
        </Text>
      )}
    </>
  )
}

function Breadcrumb(props: { readonly title: string; readonly saving: boolean; readonly onBack: () => void }) {
  return (
    <View
      testID="automation-breadcrumb"
      style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingTop: 8 }}
    >
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        testID="automation-breadcrumb-back"
        accessibilityLabel="返回自动化"
        disabled={props.saving}
        hoverStyle={{ backgroundColor: token('sidebar-accent') }}
        onPress={() => {
          if (!props.saving) props.onBack()
        }}
        style={{
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
        }}
      >
        <Text style={{ fontSize: 14, lineHeight: 20, color: token('muted-foreground') }}>自动化</Text>
      </Button>
      <Icon name="ChevronRight" color={token('cp-ink-subtle')} size={14} />
      <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, numberOfLines: 1, color: token('foreground') }}>
        {props.title}
      </Text>
    </View>
  )
}

function StatusBadge(props: { readonly enabled: boolean }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: token('sidebar-accent'),
      }}
    >
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: props.enabled ? token('success') : token('muted-foreground'),
        }}
      />
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>
        {props.enabled ? '运行中' : '已暂停'}
      </Text>
    </View>
  )
}

function Field(props: { readonly label: string; readonly aside?: string; readonly children?: JSX.Element }) {
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>
          {props.label}
        </Text>
        {props.aside === undefined ? null : (
          <Text style={{ flexShrink: 1, fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
            {props.aside}
          </Text>
        )}
      </View>
      <View style={{ marginTop: 8 }}>{props.children}</View>
    </View>
  )
}

function EditActions(props: {
  readonly automation: AutomationView
  readonly enabled: boolean
  readonly hasSchedule: boolean
  readonly blocked: boolean
  readonly saving: boolean
  readonly session: AutomationsSession
  readonly onSave: () => void
  readonly onDelete: () => void
  readonly onToggleEnabled: (enabled: boolean) => void
}) {
  const open = signal(false)
  const active = () =>
    props.session.runsOf(props.automation.id).find((run) => run.outcome === 'running' || run.outcome === 'awaiting')
  return (
    <>
      <Button testID="automation-save" variant="secondary" size="sm" disabled={props.blocked} onPress={props.onSave}>
        {props.saving ? '保存中…' : '保存'}
      </Button>
      <Button
        testID="automation-run-now"
        variant="secondary"
        size="sm"
        disabled={props.saving || active() !== undefined}
        onPress={() => void props.session.runNow(props.automation.id)}
      >
        立即运行
      </Button>
      <DropdownMenu
        testID="automation-more"
        open={open()}
        onOpenChange={(event) => open.set(event.open)}
        placement="bottom"
        align="end"
        contentStyle={{ width: 176 }}
        trigger={
          <Button
            variant="ghost"
            class="h-auto justify-start p-0 font-normal"
            accessibilityLabel="更多操作"
            accessibilityState={{ expanded: open() }}
            hoverStyle={{ backgroundColor: token('divider') }}
            style={{
              width: 32,
              height: 32,
              borderRadius: token('radius-md'),
              borderCurve: 'continuous',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: token('divider'),
            }}
          >
            <Icon name="MoreHorizontal" color={token('foreground')} />
          </Button>
        }
      >
        {props.hasSchedule ? (
          <DropdownMenuItem
            testID="automation-toggle-enabled"
            onSelect={() => {
              open.set(false)
              props.onToggleEnabled(!props.enabled)
            }}
          >
            <Icon name={props.enabled ? 'CirclePause' : 'PlayCircle'} color={token('foreground')} />
            {props.enabled ? '暂停' : '启用'}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          testID="automation-delete"
          variant="destructive"
          disabled={active() !== undefined}
          onSelect={() => {
            open.set(false)
            props.onDelete()
          }}
        >
          <Icon name="Trash" color={token('destructive')} />
          删除
        </DropdownMenuItem>
      </DropdownMenu>
    </>
  )
}

function OptionRow(props: {
  readonly label: string
  readonly help: string
  readonly children?: JSX.Element
  readonly link?: { readonly label: string; readonly onPress: () => void } | undefined
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        paddingHorizontal: 16,
        paddingVertical: 10,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>{props.label}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
          <Text style={{ flexShrink: 1, fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
            {props.help}
          </Text>
          {props.link === undefined ? null : (
            <Button
              variant="ghost"
              class="h-auto justify-start p-0 font-normal"
              accessibilityLabel={props.link.label}
              onPress={props.link.onPress}
            >
              <Text style={{ fontSize: 12, lineHeight: 18, color: token('foreground') }}>{props.link.label}</Text>
            </Button>
          )}
        </View>
      </View>
      {props.children}
    </View>
  )
}

function RunOptionsField(props: {
  readonly threadMode: () => 'new' | 'continue'
  readonly threadId: () => string | null
  readonly notify: () => 'attention' | 'always' | 'never'
  readonly catchUp: () => boolean
  readonly hasSchedule: () => boolean
  readonly timeoutText: () => string
  readonly onThreadModeChange: (mode: 'new' | 'continue') => void
  readonly onNotifyChange: (notify: 'attention' | 'always' | 'never') => void
  readonly onCatchUpChange: (value: boolean) => void
  readonly onTimeoutTextChange: (value: string) => void
  readonly onOpenThread: (threadId: string) => void
}) {
  return (
    <Field label="运行方式">
      <View
        style={{
          borderWidth: 1,
          borderColor: token('divider'),
          borderRadius: token('radius-lg'),
          borderCurve: 'continuous',
          backgroundColor: token('popover'),
          overflow: 'hidden',
        }}
      >
        <OptionRow
          label="对话"
          help={THREAD_HELP[props.threadMode()]}
          link={
            props.threadMode() === 'continue' && props.threadId() !== null
              ? { label: '打开这条对话', onPress: () => props.onOpenThread(props.threadId() as string) }
              : undefined
          }
        >
          <Segmented
            testID="automation-thread-mode"
            value={props.threadMode()}
            options={THREAD_OPTIONS}
            itemTestID={(value) => `automation-thread-mode-${value}`}
            onChange={({ value }) => props.onThreadModeChange(value)}
          />
        </OptionRow>
        <View style={{ height: 1, backgroundColor: token('divider-subtle') }} />
        <OptionRow label="通知" help={NOTIFY_HELP[props.notify()]}>
          <Segmented
            testID="automation-notify"
            value={props.notify()}
            options={NOTIFY_OPTIONS}
            itemTestID={(value) => `automation-notify-${value}`}
            onChange={({ value }) => props.onNotifyChange(value)}
          />
        </OptionRow>
        {props.hasSchedule() ? (
          <>
            <View style={{ height: 1, backgroundColor: token('divider-subtle') }} />
            <OptionRow label="错过补跑" help="应用未运行时错过的任务，启动后补跑一次。">
              <Switch
                testID="automation-catch-up"
                size="md"
                checked={props.catchUp()}
                accessibilityLabel="错过补跑"
                onChange={({ checked }) => props.onCatchUpChange(checked)}
              />
            </OptionRow>
          </>
        ) : null}
        <View style={{ height: 1, backgroundColor: token('divider-subtle') }} />
        <OptionRow label="单次运行时限" help={timeoutNoteOf(props.timeoutText())}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <TextField
              variant="bare"
              testID="automation-timeout"
              accessibilityLabel="单次运行时限（秒）"
              value={props.timeoutText()}
              onChange={({ value }) => props.onTimeoutTextChange(value)}
              style={{
                width: 64,
                height: 28,
                minHeight: 28,
                paddingHorizontal: 8,
                textAlign: 'right',
                fontSize: 12,
                lineHeight: 16,
                fontVariant: ['tabular-nums'],
                borderRadius: token('radius-md'),
                borderCurve: 'continuous',
                backgroundColor: token('sidebar-accent'),
                color: token('foreground'),
              }}
            />
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>秒</Text>
          </View>
        </OptionRow>
      </View>
    </Field>
  )
}

function ConfirmDialog(props: {
  readonly testID: string
  readonly open: boolean
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
  readonly destructive?: boolean
  readonly busy?: boolean
  readonly onClose: () => void
  readonly onConfirm: () => void
}) {
  return (
    <AlertDialog
      open={props.open}
      onOpenChange={(event) => {
        if (!event.open && event.reason !== 'select' && props.busy !== true) props.onClose()
      }}
    >
      <AlertDialogContent testID={props.testID} size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription>{props.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel testID="confirm-cancel" disabled={props.busy === true} onPress={props.onClose}>
            取消
          </AlertDialogCancel>
          <AlertDialogAction
            testID="confirm-accept"
            variant={props.destructive === true ? 'destructive' : 'default'}
            loading={props.busy === true}
            onPress={props.onConfirm}
          >
            {props.busy === true ? '处理中…' : props.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
