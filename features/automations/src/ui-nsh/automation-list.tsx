import { AppMenu, AppMenuItem, AppMenuSeparator, ConfirmDialog, color, Icon, Switch } from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'
import {
  type AutomationRunView,
  type AutomationView,
  activeRunOf,
  describeSchedule,
  dispatchNoteOf,
  planLineOf,
} from './automation-view'
import type { AutomationsSession } from './automations-session'
import { AUTOMATION_TEMPLATES, type AutomationTemplateView, TEMPLATE_GLYPHS } from './templates'

const STATUS_FILTERS = ['全部', '进行中', '已完成', '失败'] as const

type StatusFilter = (typeof STATUS_FILTERS)[number]

function matchesFilter(runs: readonly AutomationRunView[], filter: StatusFilter): boolean {
  if (filter === '全部') return true
  if (filter === '进行中') return activeRunOf(runs) !== null
  const run = runs[0] ?? null
  return filter === '已完成' ? run?.outcome === 'succeeded' : run?.outcome === 'failed'
}

export interface AutomationListProps {
  readonly session: AutomationsSession
  readonly onCreateBlank: () => void
  readonly onOpen: (automationId: string) => void
  readonly onPickTemplate: (template: AutomationTemplateView) => void
}

export function AutomationList(props: AutomationListProps) {
  const filter = signal<StatusFilter>('全部')
  const deleting = signal<AutomationView | null>(null)
  const items = () => props.session.items()
  const visible = () => items().filter((automation) => matchesFilter(props.session.runsOf(automation.id), filter()))

  return (
    <>
      {items().length === 0 ? (
        <View
          style={{
            marginTop: 32,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 20,
            paddingHorizontal: 24,
            paddingVertical: 64,
            borderWidth: 1,
            borderColor: color('divider'),
            borderRadius: 16,
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>还没有定时任务</Text>
          <CreateButton onPress={props.onCreateBlank} />
        </View>
      ) : (
        <>
          <View style={{ marginTop: 24, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <Each of={STATUS_FILTERS} key="index">
                {(tab) => (
                  <View
                    role="button"
                    accessibilityLabel={tab()}
                    accessibilityState={{ selected: filter() === tab() }}
                    onPress={() => filter.set(tab())}
                    hoverStyle={{ backgroundColor: color('sidebar-accent') }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 8,
                      backgroundColor: filter() === tab() ? color('sidebar-accent') : 'transparent',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        color: filter() === tab() ? color('foreground') : color('muted-foreground'),
                      }}
                    >
                      {tab()}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
            <View style={{ flex: 1 }} />
            <View
              testID="automation-refresh"
              role="button"
              accessibilityLabel="刷新自动化目录"
              onPress={() => void props.session.refresh()}
              hoverStyle={{ backgroundColor: color('sidebar-accent') }}
              style={{ width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="RefreshCw" color={color('muted-foreground')} />
            </View>
            <CreateButton onPress={props.onCreateBlank} />
          </View>

          <KeepAwakeRow />

          <Text style={{ marginTop: 24, fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
            已创建任务
          </Text>

          {visible().length === 0 ? (
            <Text
              style={{
                paddingVertical: 40,
                textAlign: 'center',
                fontSize: 12,
                lineHeight: 16,
                color: color('muted-foreground'),
              }}
            >
              这个筛选下没有任务
            </Text>
          ) : (
            <View style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
              <Each of={visible()} key={(automation) => automation.id}>
                {(automation) => (
                  <TaskCard
                    automation={automation()}
                    session={props.session}
                    onDelete={() => deleting.set(automation())}
                    onOpen={() => props.onOpen(automation().id)}
                  />
                )}
              </Each>
            </View>
          )}
        </>
      )}

      <TemplateGallery onPick={props.onPickTemplate} />

      <ConfirmDelete target={deleting()} session={props.session} onClose={() => deleting.set(null)} />
    </>
  )
}

function CreateButton(props: { readonly onPress: () => void }) {
  return (
    <View
      testID="automation-create-button"
      role="button"
      accessibilityLabel="创建定时任务"
      hoverStyle={{ opacity: 0.9 }}
      onPress={props.onPress}
      style={{
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: 10,
        backgroundColor: color('foreground'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: color('background') }}>创建定时任务</Text>
    </View>
  )
}

function KeepAwakeRow() {
  const keepAwake = signal(false)
  return (
    <View
      testID="automation-keep-awake"
      style={{
        marginTop: 20,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 20,
        paddingVertical: 14,
        borderWidth: 1,
        borderColor: color('divider'),
        borderRadius: 16,
      }}
    >
      <Icon name="Info" color={color('muted-foreground')} />
      <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>运行会话时保持电脑唤醒</Text>
      <View style={{ flex: 1 }} />
      <Switch
        testID="automation-keep-awake-switch"
        size="md"
        value={keepAwake()}
        accessibilityLabel="运行会话时保持电脑唤醒"
        onChange={(value) => keepAwake.set(value)}
      />
    </View>
  )
}

function TaskCard(props: {
  readonly automation: AutomationView
  readonly session: AutomationsSession
  readonly onDelete: () => void
  readonly onOpen: () => void
}) {
  const runs = () => props.session.runsOf(props.automation.id)
  const active = () => activeRunOf(runs())
  const paused = () =>
    !props.automation.enabled &&
    (props.automation.schedule.cron !== null ||
      props.automation.schedule.at !== null ||
      (props.automation.schedule.rule ?? null) !== null)
  const dispatchNote = dispatchNoteOf(props.automation)
  return (
    <View
      testID={`automation-${props.automation.id}`}
      style={{
        flexDirection: 'column',
        borderWidth: 1,
        borderColor: color('divider'),
        borderRadius: 12,
        backgroundColor: color('card'),
        paddingHorizontal: 16,
        paddingVertical: 14,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            lineHeight: 16,
            fontWeight: '500',
            numberOfLines: 1,
            color: color('foreground'),
          }}
        >
          {props.automation.title}
        </Text>
        <TaskMenu
          automation={props.automation}
          session={props.session}
          active={active()}
          onDelete={props.onDelete}
          onOpen={props.onOpen}
        />
      </View>

      <Text
        style={{
          marginTop: 6,
          fontSize: 12,
          lineHeight: 20,
          numberOfLines: 2,
          color: color('muted-foreground'),
        }}
      >
        {props.automation.prompt}
      </Text>

      {props.automation.issue === null ? null : (
        <Text style={{ marginTop: 6, fontSize: 12, lineHeight: 16, color: color('destructive') }}>
          {props.automation.issue}
        </Text>
      )}
      {dispatchNote === null ? null : (
        <Text style={{ marginTop: 6, fontSize: 12, lineHeight: 16, color: color('destructive') }}>{dispatchNote}</Text>
      )}

      <View style={{ flex: 1, minHeight: 0 }} />

      <View style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0, flexShrink: 1 }}>
          <Icon name="Clock" color={paused() ? color('muted-foreground') : color('success')} />
          <Text
            style={{
              flexShrink: 1,
              fontSize: 12,
              lineHeight: 16,
              numberOfLines: 1,
              color: paused() ? color('muted-foreground') : color('success'),
            }}
          >
            {planLineOf(props.automation)}
          </Text>
        </View>
        <View style={{ flex: 1 }} />
        <View
          style={{
            flexShrink: 0,
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 8,
            backgroundColor: color('sidebar-accent'),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
            {`已运行 ${String(runs().length)}\u00A0次`}
          </Text>
        </View>
      </View>
    </View>
  )
}

function TaskMenu(props: {
  readonly automation: AutomationView
  readonly session: AutomationsSession
  readonly active: AutomationRunView | null
  readonly onDelete: () => void
  readonly onOpen: () => void
}) {
  const open = signal(false)
  const busy = () => props.session.pending().some((key) => key.endsWith(`:${props.automation.id}`))
  const hasPlan = () =>
    props.automation.schedule.cron !== null ||
    props.automation.schedule.at !== null ||
    (props.automation.schedule.rule ?? null) !== null
  return (
    <AppMenu
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="bottom"
      align="end"
      offset={4}
      popupStyle={{ width: 176 }}
      trigger={
        <View
          testID={`automation-menu-${props.automation.id}`}
          role="button"
          accessibilityLabel={`${props.automation.title}的操作`}
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{
            width: 24,
            height: 24,
            flexShrink: 0,
            borderRadius: 8,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="Ellipsis" color={color('muted-foreground')} />
        </View>
      }
    >
      {props.active === null ? (
        <AppMenuItem
          testID={`automation-run-${props.automation.id}`}
          disabled={busy()}
          onSelect={() => {
            open.set(false)
            void props.session.runNow(props.automation.id)
          }}
        >
          <Icon name="Play" color={color('foreground')} />
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>立即运行</Text>
        </AppMenuItem>
      ) : (
        <AppMenuItem
          disabled={busy()}
          onSelect={() => {
            open.set(false)
            void props.session.cancel(props.active?.id ?? '')
          }}
        >
          <Icon name="Square" color={color('foreground')} />
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>停止运行</Text>
        </AppMenuItem>
      )}

      {hasPlan() ? (
        <AppMenuItem
          disabled={busy()}
          onSelect={() => {
            open.set(false)
            void props.session.setEnabled(props.automation.id, !props.automation.enabled)
          }}
        >
          <Icon name={props.automation.enabled ? 'Pause' : 'CirclePlay'} color={color('foreground')} />
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>
            {props.automation.enabled ? '暂停' : '启用'}
          </Text>
        </AppMenuItem>
      ) : null}

      <AppMenuItem
        testID={`automation-edit-${props.automation.id}`}
        disabled={busy()}
        onSelect={() => {
          open.set(false)
          props.onOpen()
        }}
      >
        <Icon name="Pencil" color={color('foreground')} />
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>编辑定时任务</Text>
      </AppMenuItem>

      <AppMenuSeparator />

      <AppMenuItem
        destructive
        disabled={busy() || props.active !== null}
        onSelect={() => {
          open.set(false)
          props.onDelete()
        }}
      >
        <Icon name="Trash" color={color('destructive')} />
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('destructive') }}>删除</Text>
      </AppMenuItem>
    </AppMenu>
  )
}

function ConfirmDelete(props: {
  readonly target: AutomationView | null
  readonly session: AutomationsSession
  readonly onClose: () => void
}) {
  return (
    <ConfirmDialog
      open={props.target !== null}
      testID="automation-delete-dialog"
      title="删除这条自动化？"
      description="删除任务定义及保留的运行索引。已有对话内容不会删除。"
      confirmLabel="删除"
      destructive
      onClose={props.onClose}
      onConfirm={() => {
        const target = props.target
        props.onClose()
        if (target !== null) void props.session.remove(target.id)
      }}
    />
  )
}

function TemplateGallery(props: { readonly onPick: (template: AutomationTemplateView) => void }) {
  return (
    <View style={{ marginTop: 40, borderTopWidth: 1, borderTopColor: color('divider'), paddingTop: 32 }}>
      <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>定时任务模板</Text>
      <View
        style={{
          marginTop: 12,
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 12,
        }}
      >
        <Each of={AUTOMATION_TEMPLATES} key={(template) => template.id}>
          {(template) => (
            <View
              testID={`automation-template-${template().id}`}
              role="button"
              accessibilityLabel={`使用模板：${template().title}`}
              onPress={() => props.onPick(template())}
              hoverStyle={{ backgroundColor: color('popup-highlight') }}
              style={{
                flexDirection: 'column',
                borderWidth: 1,
                borderColor: color('divider'),
                borderRadius: 12,
                backgroundColor: color('card'),
                paddingHorizontal: 16,
                paddingVertical: 14,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name={TEMPLATE_GLYPHS[template().id] ?? 'FileText'} color={color('muted-foreground')} size={14} />
                <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: color('foreground') }}>
                  {template().title}
                </Text>
              </View>
              <Text
                style={{
                  marginTop: 6,
                  fontSize: 12,
                  lineHeight: 20,
                  numberOfLines: 2,
                  color: color('muted-foreground'),
                }}
              >
                {template().description}
              </Text>
              <View style={{ flex: 1, minHeight: 0 }} />
              <Text style={{ marginTop: 10, fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
                {describeSchedule(template().schedule)}
              </Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  )
}
