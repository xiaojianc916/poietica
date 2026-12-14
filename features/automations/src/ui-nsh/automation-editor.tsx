import {
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  Button,
  ConfirmDialog,
  color,
  Icon,
  Segmented,
  Switch,
  TextField,
} from '@poietica/design-system/nsh'
import {
  Composer,
  type ControlsPayload,
  type SessionConfigControl,
  sessionConfigControlsOf,
  sessionControlRows,
} from '@poietica/feature-composer/ui-nsh'
import { effect, Scroll, type Signal, signal, Text, View } from 'nsh'
import { AutomationRunHistory } from './automation-run-history'
import { AutomationScheduleField } from './automation-schedule-field'
import {
  type AutomationDraftView,
  type AutomationView,
  draftOf,
  formatDateTime,
  hasPlan,
  localTimeZone,
  type ScheduleView,
  sameDraft,
} from './automation-view'
import type { AutomationsSession } from './automations-session'
import { PosturePicker } from './posture-picker'

export type { AutomationDraftView, AutomationRunView, AutomationView, ScheduleView } from './automation-view'

/*
 * 编辑器：照 `ui/automation-editor.tsx` 逐条搬。
 *
 *   面包屑   nav 4 上 / 8 左右、14 号字：「自动化」幽灵钮 + 右箭头 + 当前标题
 *   正文     768 居中、32 左右、64 下；标题 mt-24 / 30 号 600、说明 mt-8 / 12 号 20 行高
 *   工具条   mt-24、间距 12：分段（设置 / 历史）+ 右侧动作（创建 / 保存 + 立即运行 + 更多）
 *   表单     间距 28；字段标题 14/500、说明在右；输入 44 高 / 12 圆角
 *   状态     胶囊 sidebar-accent、圆点 6、12 号字；右侧「启用周期任务」12 + 开关
 *   运行方式 12 圆角卡、分隔线、每行 4/16、名 12 + 说明 12/20
 */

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
  new: '每次运行开一条新对话，互不影响。',
  continue: '首次运行新建对话，此后均在该对话中续跑并继承上下文。该对话正忙时，本次运行跳过并记入运行记录。',
}

const NOTIFY_HELP: Readonly<Record<'attention' | 'always' | 'never', string>> = {
  attention: '失败、等待你批准、超时，或 agent 汇报需要你看时，发系统通知。',
  always: '每次运行结束都发系统通知。',
  never: '不发系统通知；结果只记在历史里。',
}

const FORM_GAP = 28

export interface AutomationEditorProps {
  readonly automationId: string
  readonly session: AutomationsSession
  readonly workspaces: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId: string | null
  /** 模板 / 新建带过来的草稿：挂载时读一次（props 在 nsh 里就是首帧快照）。 */
  readonly pendingDraft: AutomationDraftView | null
  readonly onBack: () => void
  readonly onOpenThread: (threadId: string) => void
  readonly onAddWorkspace: () => void
}

export function AutomationEditor(props: AutomationEditorProps) {
  const automation = (): AutomationView | null =>
    props.automationId === 'new' ? null : props.session.automation(props.automationId)

  /* 草稿是这一页的初值：整页只读一次，之后由各信号自己走。 */
  const baseline = automation() === null ? null : draftOf(automation() as AutomationView)
  const start: AutomationDraftView = props.pendingDraft ??
    baseline ?? {
      title: '',
      prompt: '',
      schedule: { cron: null, at: null, timeZone: localTimeZone() },
      workspaceId: props.activeWorkspaceId ?? '',
      posture: 'auto-edit',
      model: null,
      thinking: null,
      threadMode: 'new',
      threadId: null,
      notify: 'attention',
      catchUp: true,
    }

  const title = signal(start.title)
  const prompt = signal(start.prompt)
  const schedule = signal<ScheduleView>(start.schedule)
  const posture = signal(start.posture)
  const model = signal(start.model)
  const thinking = signal<string | null>(start.thinking)
  const threadMode = signal(start.threadMode)
  const notify = signal(start.notify)
  const catchUp = signal(start.catchUp)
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
  })

  const dirty = () => (automation() === null ? true : baseline === null || !sameDraft(next(), baseline))
  const ready = () =>
    title().trim() !== '' &&
    prompt().trim() !== '' &&
    workspaceId().trim() !== '' &&
    preview() !== null &&
    preview()?.problem === null
  const hasSchedule = () => hasPlan(schedule())

  /*
   * 预览：改动停下 300ms 再问，且只认当前这一刻的调度 —— 改了 cron 而新结果还没回来时，
   * 旧预览不能冒充新的（原版按 key 比）。
   */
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
          previewError.set(messageOf(error))
        },
      )
    }, 300)
    return () => clearTimeout(timer)
  })

  /* 模型与档位清单：先读默认那份；选了具体模型再按它读一份档位梯子。 */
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
    <View testID="automation-editor" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
      {/* 面包屑是这一页的家具，贴面板内缘；正文那条居中列从它下面起（原版 EditorBreadcrumb 同一条）。 */}
      <Breadcrumb
        title={automation() === null ? '新建任务' : (automation()?.title ?? '')}
        saving={saving()}
        onBack={requestBack}
      />
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ width: '100%', maxWidth: 768, alignSelf: 'center', paddingHorizontal: 32, paddingBottom: 64 }}>
          <Text style={{ marginTop: 24, fontSize: 24, lineHeight: 32, fontWeight: '600', color: color('foreground') }}>
            {automation() === null ? '新建定时任务' : '编辑定时任务'}
          </Text>
          <Text style={{ marginTop: 8, fontSize: 12, lineHeight: 20, color: color('muted-foreground') }}>
            配置任务的执行时间、指令和运行方式。
          </Text>

          <View style={{ marginTop: 24, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Segmented
              testID="automation-editor-view"
              value={view()}
              options={EDITOR_VIEWS}
              onChange={(value) => view.set(value)}
            />
            <View style={{ flex: 1 }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {automation() === null ? (
                <Button
                  testID="automation-create"
                  variant="default"
                  size="sm"
                  class="bg-foreground text-background"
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
        open={confirmingDelete()}
        testID="automation-delete-dialog"
        title="删除这条自动化？"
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
        open={confirmingBack()}
        testID="automation-discard-dialog"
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/*
 * 设置面：状态 / 标题 / 调度 / 指令 / 运行方式。
 *
 * 每个会变的格子都传**信号本身**（不是取值）：子组件在自己的绑定里读，才跟着输入走。
 */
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
                <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>启用周期任务</Text>
                <Switch
                  testID="automation-enabled"
                  size="md"
                  value={props.enabled()}
                  accessibilityLabel="启用周期任务"
                  onChange={(value) => props.enabled.set(value)}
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
          onChange={(value) => props.title.set(value)}
          style={{
            height: 44,
            minHeight: 44,
            paddingHorizontal: 16,
            fontSize: 14,
            lineHeight: 20,
            borderWidth: 1,
            borderColor: color('divider'),
            borderRadius: 12,
            backgroundColor: color('popover'),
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
        {/* 与新建对话同一张卡：卡体、工具条、上下文栏全归 composer；这里只接数据与回调。 */}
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
              /* 换模型先把档位退回「跟随设置」：新模型的梯子可能没有旧档位。 */
              props.thinking.set(null)
              return
            }
            if (controlId === 'thought') props.thinking.set(value)
          }}
          leading={<PosturePicker posture={props.posture()} onChange={(value) => props.posture.set(value)} />}
          onSelectWorkspace={(id) => props.workspaceId.set(id)}
          onAddWorkspace={props.onAddWorkspace}
        />
      </Field>

      <RunOptionsField
        catchUp={() => props.catchUp()}
        hasSchedule={() => props.hasSchedule()}
        notify={() => props.notify()}
        threadId={props.baselineThreadId}
        threadMode={() => props.threadMode()}
        onCatchUpChange={(value) => props.catchUp.set(value)}
        onNotifyChange={(value) => props.notify.set(value)}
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
        <Text style={{ marginBottom: 16, fontSize: 14, lineHeight: 20, color: color('destructive') }}>
          {props.message}
        </Text>
      )}
      {props.dispatch === null ? null : (
        <Text style={{ marginBottom: 16, fontSize: 14, lineHeight: 20, color: color('destructive') }}>
          {props.dispatch}
        </Text>
      )}
      {props.issue === null ? null : (
        <Text style={{ marginBottom: 16, fontSize: 14, lineHeight: 20, color: color('destructive') }}>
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
      <View
        testID="automation-breadcrumb-back"
        role="button"
        accessibilityLabel="返回自动化"
        disabled={props.saving}
        hoverStyle={{ backgroundColor: color('sidebar-accent') }}
        onPress={() => {
          if (!props.saving) props.onBack()
        }}
        style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 }}
      >
        <Text style={{ fontSize: 14, lineHeight: 20, color: color('muted-foreground') }}>自动化</Text>
      </View>
      <Icon name="ChevronRight" color={color('cp-ink-subtle')} size={14} />
      <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, numberOfLines: 1, color: color('foreground') }}>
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
        borderRadius: 10,
        backgroundColor: color('sidebar-accent'),
      }}
    >
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: 999,
          backgroundColor: props.enabled ? color('success') : color('muted-foreground'),
        }}
      />
      <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>
        {props.enabled ? '运行中' : '已暂停'}
      </Text>
    </View>
  )
}

function Field(props: { readonly label: string; readonly aside?: string; readonly children: unknown }) {
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>
          {props.label}
        </Text>
        {props.aside === undefined ? null : (
          <Text style={{ flexShrink: 1, fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
            {props.aside}
          </Text>
        )}
      </View>
      <View style={{ marginTop: 8 }}>{props.children as never}</View>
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
      <Button testID="automation-save" variant="soft" size="sm" disabled={props.blocked} onPress={props.onSave}>
        {props.saving ? '保存中…' : '保存'}
      </Button>
      <Button
        testID="automation-run-now"
        variant="soft"
        size="sm"
        disabled={props.saving || active() !== undefined}
        onPress={() => void props.session.runNow(props.automation.id)}
      >
        立即运行
      </Button>
      <AppMenu
        testID="automation-more"
        open={open()}
        onOpenChange={(event) => open.set(event.open)}
        placement="bottom"
        align="end"
        offset={4}
        popupStyle={{ width: 176 }}
        trigger={
          <View
            role="button"
            accessibilityLabel="更多操作"
            accessibilityState={{ expanded: open() }}
            hoverStyle={{ backgroundColor: color('divider') }}
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: color('divider'),
            }}
          >
            <Icon name="Ellipsis" color={color('foreground')} />
          </View>
        }
      >
        {props.hasSchedule ? (
          <AppMenuItem
            testID="automation-toggle-enabled"
            onSelect={() => {
              open.set(false)
              props.onToggleEnabled(!props.enabled)
            }}
          >
            <Icon name={props.enabled ? 'CirclePause' : 'CirclePlay'} color={color('foreground')} />
            <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>
              {props.enabled ? '暂停' : '启用'}
            </Text>
          </AppMenuItem>
        ) : null}
        <AppMenuSeparator />
        <AppMenuItem
          testID="automation-delete"
          destructive
          disabled={active() !== undefined}
          onSelect={() => {
            open.set(false)
            props.onDelete()
          }}
        >
          <Icon name="Trash" color={color('destructive')} />
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('destructive') }}>删除</Text>
        </AppMenuItem>
      </AppMenu>
    </>
  )
}

function OptionRow(props: {
  readonly label: string
  readonly help: string
  readonly children?: unknown
  readonly link?: { readonly label: string; readonly onPress: () => void } | undefined
}) {
  return (
    <View style={{ gap: 6, paddingHorizontal: 16, paddingVertical: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>{props.label}</Text>
        <View style={{ flex: 1 }} />
        {props.children as never}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: color('muted-foreground') }}>{props.help}</Text>
        {props.link === undefined ? null : (
          <View role="button" accessibilityLabel={props.link.label} onPress={props.link.onPress}>
            <Text style={{ fontSize: 12, lineHeight: 20, color: color('foreground') }}>{props.link.label}</Text>
          </View>
        )}
      </View>
    </View>
  )
}

function RunOptionsField(props: {
  readonly threadMode: () => 'new' | 'continue'
  readonly threadId: () => string | null
  readonly notify: () => 'attention' | 'always' | 'never'
  readonly catchUp: () => boolean
  readonly hasSchedule: () => boolean
  readonly onThreadModeChange: (mode: 'new' | 'continue') => void
  readonly onNotifyChange: (notify: 'attention' | 'always' | 'never') => void
  readonly onCatchUpChange: (value: boolean) => void
  readonly onOpenThread: (threadId: string) => void
}) {
  return (
    <Field label="运行方式">
      <View
        style={{
          borderWidth: 1,
          borderColor: color('divider'),
          borderRadius: 12,
          backgroundColor: color('popover'),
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
            onChange={(value) => props.onThreadModeChange(value)}
          />
        </OptionRow>
        <View style={{ height: 1, backgroundColor: color('divider-subtle') }} />
        <OptionRow label="通知" help={NOTIFY_HELP[props.notify()]}>
          <Segmented
            testID="automation-notify"
            value={props.notify()}
            options={NOTIFY_OPTIONS}
            onChange={(value) => props.onNotifyChange(value)}
          />
        </OptionRow>
        {props.hasSchedule() ? (
          <>
            <View style={{ height: 1, backgroundColor: color('divider-subtle') }} />
            <OptionRow label="错过补跑" help="应用没开着时错过的那一次，下次启动后补跑一次（错过多次也只补一次）。">
              <Switch
                testID="automation-catch-up"
                size="md"
                value={props.catchUp()}
                accessibilityLabel="错过补跑"
                onChange={(value) => props.onCatchUpChange(value)}
              />
            </OptionRow>
          </>
        ) : null}
      </View>
    </Field>
  )
}
