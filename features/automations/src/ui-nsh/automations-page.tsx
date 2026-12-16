import { color } from '@poietica/design-system/nsh'
import { effect, Scroll, signal, Text, View } from 'nsh'
import { AutomationEditor } from './automation-editor'
import { AutomationList } from './automation-list'
import { type AutomationDraftView, localTimeZone } from './automation-view'
import type { AutomationsSession } from './automations-session'
import type { AutomationTemplateView } from './templates'

export type { AutomationRunView, AutomationView } from './automation-view'

/** 外层（对话页头的「创建定时任务」或工具卡的「打开任务」）送进来的一次打开请求；id 递增，避免同一份草稿重开。 */
export interface AutomationOpenRequest {
  readonly id: number
  /** 新建时带进来的预填草稿；打开已有任务时为 null。 */
  readonly draft: AutomationDraftView | null
  /** 打开已有的某个任务；缺席 / null 表示新建（用 draft）。 */
  readonly automationId?: string | null
}

/*
 * 自动化页：列表与编辑器两面（原版是同一组件里的 list / editor 内部状态，新架构是两个路由面）。
 *
 * 列表：768 居中、pt-40 pb-64 px-32、30 号标题 + 12/20 说明（照 automations-surface）。
 * 编辑器自己带滚动与面包屑，外壳只给一面。
 *
 * 开哪一面由这一页自己记：nsh 外壳的 surface 只有 'automations' 一个值，编辑器是它的下一层。
 * 组件只跑一次，所以 `screen()` 只在 JSX 绑定里读 —— 顶层的 `if` 会把整页冻在首帧。
 */

export interface AutomationsPageProps {
  readonly session: AutomationsSession
  readonly workspaces: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId: string | null
  readonly onOpenThread: (threadId: string) => void
  readonly onAddWorkspace: () => void
  /** 带预填草稿的打开请求；取值函数才是响应式的（组件体只跑一次）。 */
  readonly request?: () => AutomationOpenRequest | null
  /** 请求已消费：外层清掉信号，离开再回来不重复弹编辑器。 */
  readonly onRequestConsumed?: (id: number) => void
}

type Screen = { readonly kind: 'list' } | { readonly kind: 'edit'; readonly automationId: string }

export function AutomationsPage(props: AutomationsPageProps) {
  const screen = signal<Screen>({ kind: 'list' })
  /* 模板 / 新建带过来的草稿：编辑器按 id 变化读一次，读完就清（原版 store.pendingDraft 的同一条规矩）。 */
  const pendingDraft = signal<AutomationDraftView | null>(null)
  const editingId = signal<string | null>(null)

  const openEditor = (automationId: string, draft: AutomationDraftView | null): void => {
    pendingDraft.set(draft)
    editingId.set(automationId)
    screen.set({ kind: 'edit', automationId })
  }

  const blankDraft = (): AutomationDraftView => ({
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
  })

  const startBlank = (): void => openEditor('new', blankDraft())

  const startTemplate = (template: AutomationTemplateView): void => {
    openEditor('new', {
      ...blankDraft(),
      title: template.title,
      prompt: template.prompt,
      schedule: { cron: template.schedule, at: null, timeZone: localTimeZone() },
    })
  }

  /* 对话页头「创建定时任务」/ 工具卡「打开任务」：外层把预填草稿或任务号送进来，这里只负责进对应编辑面。 */
  let handledRequest = 0
  effect(() => {
    const request = props.request?.() ?? null
    if (request === null || request.id === handledRequest) return
    handledRequest = request.id
    if (typeof request.automationId === 'string' && request.automationId !== '') {
      openEditor(request.automationId, null)
    } else {
      openEditor('new', request.draft)
    }
    props.onRequestConsumed?.(request.id)
  })

  return (
    <If
      when={screen().kind === 'edit'}
      else={
        <AutomationsListScreen
          {...props}
          onCreateBlank={startBlank}
          onOpen={(id) => openEditor(id, null)}
          onPickTemplate={startTemplate}
        />
      }
    >
      {() => (
        <AutomationEditor
          automationId={editingId() ?? 'new'}
          session={props.session}
          workspaces={props.workspaces}
          activeWorkspaceId={props.activeWorkspaceId}
          pendingDraft={pendingDraft()}
          onBack={() => screen.set({ kind: 'list' })}
          onOpenThread={props.onOpenThread}
          onAddWorkspace={props.onAddWorkspace}
        />
      )}
    </If>
  )
}

function AutomationsListScreen(
  props: AutomationsPageProps & {
    readonly onCreateBlank: () => void
    readonly onOpen: (automationId: string) => void
    readonly onPickTemplate: (template: AutomationTemplateView) => void
  },
) {
  return (
    <View testID="automations-page" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            width: '100%',
            maxWidth: 768,
            alignSelf: 'center',
            paddingTop: 40,
            paddingHorizontal: 32,
            paddingBottom: 64,
          }}
        >
          <Text style={{ fontSize: 30, lineHeight: 36, fontWeight: '600', color: color('foreground') }}>自动化</Text>
          <Text style={{ marginTop: 8, fontSize: 12, lineHeight: 20, color: color('muted-foreground') }}>
            按计划运行任务，或在需要时随时执行。关闭此页面不会停止任务，应用退出期间不执行。
          </Text>

          {props.session.error() === null ? null : (
            <Text style={{ marginTop: 16, fontSize: 14, lineHeight: 20, color: color('destructive') }}>
              {props.session.error()}
            </Text>
          )}
          {props.session.watchError() === null ? null : (
            <Text style={{ marginTop: 16, fontSize: 14, lineHeight: 20, color: color('destructive') }}>
              {props.session.watchError()}
            </Text>
          )}

          <If
            when={props.session.loaded()}
            else={
              <Text
                style={{
                  paddingVertical: 40,
                  textAlign: 'center',
                  fontSize: 12,
                  lineHeight: 16,
                  color: color('muted-foreground'),
                }}
              >
                {props.session.error() === null ? '正在读取自动化目录…' : '未能读取目录；请修复上述问题后刷新。'}
              </Text>
            }
          >
            {() => (
              <AutomationList
                session={props.session}
                onCreateBlank={props.onCreateBlank}
                onOpen={props.onOpen}
                onPickTemplate={props.onPickTemplate}
              />
            )}
          </If>
        </View>
      </Scroll>
    </View>
  )
}
