import { effect, Scroll, signal, Text, token, View } from 'nsh'
import { AutomationEditor } from './automation-editor'
import { AutomationList } from './automation-list'
import { type AutomationDraftView, localTimeZone } from './automation-view'
import type { AutomationsSession } from './automations-session'
import type { AutomationTemplateView } from './templates'

export type { AutomationRunView, AutomationView } from './automation-view'

export interface AutomationOpenRequest {
  readonly id: number
  readonly draft: AutomationDraftView | null
  readonly automationId?: string | null
}

export interface AutomationsPageProps {
  readonly session: AutomationsSession
  readonly workspaces: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId: string | null
  readonly onOpenThread: (threadId: string) => void
  readonly onAddWorkspace: () => void
  readonly request?: () => AutomationOpenRequest | null
  readonly onRequestConsumed?: (id: number) => void
}

type Screen = { readonly kind: 'list' } | { readonly kind: 'edit'; readonly automationId: string }

export function AutomationsPage(props: AutomationsPageProps) {
  const screen = signal<Screen>({ kind: 'list' })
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

  let handledRequest = 0
  effect(() => {
    const request = props.request?.() ?? null
    if (request === null || request.id === handledRequest) return
    handledRequest = request.id
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      if (typeof request.automationId === 'string' && request.automationId !== '') {
        openEditor(request.automationId, null)
      } else {
        openEditor('new', request.draft)
      }
      props.onRequestConsumed?.(request.id)
    })
    return () => {
      active = false
    }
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
    <View testID="automations-page" style={{ flex: 1, minHeight: 0, backgroundColor: token('background') }}>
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
          <Text style={{ fontSize: 30, lineHeight: 36, fontWeight: '600', color: token('foreground') }}>自动化</Text>
          <Text style={{ marginTop: 8, fontSize: 12, lineHeight: 20, color: token('muted-foreground') }}>
            按计划运行任务，或在需要时随时执行。关闭此页面不会停止任务，应用退出期间不执行。
          </Text>

          {props.session.error() === null ? null : (
            <Text style={{ marginTop: 16, fontSize: 14, lineHeight: 20, color: token('destructive') }}>
              {props.session.error()}
            </Text>
          )}
          {props.session.watchError() === null ? null : (
            <Text style={{ marginTop: 16, fontSize: 14, lineHeight: 20, color: token('destructive') }}>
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
                  color: token('muted-foreground'),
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
