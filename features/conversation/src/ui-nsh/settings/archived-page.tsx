import {
  Button,
  ConfirmDialog,
  color,
  hairline,
  Icon,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSelect,
  TextField,
} from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'

/*
 * 已归档页（照 features/conversation/src/ui/session/settings/archived-page.tsx 与 archived-page.css）：
 * 「管理」组一枚「全部删除」；「筛选」组是无卡面的搜索框（带放大镜）+ 项目下拉；下面是按项目分组的卡，
 * 行 54 高、标题 13/550 + 时间；行尾是幽灵删除钮（26×26）与柔和「取消归档」。空态/加载态是一块 96 高的卡面。
 */

export interface ArchivedThreadView {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly updatedAt: number
}

export interface ArchivedCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

export class ArchivedSession {
  readonly items = signal<readonly ArchivedThreadView[] | null>(null)
  readonly failure = signal<string | null>(null)
  readonly busyThreadId = signal<string | null>(null)
  readonly deletingAll = signal(false)
  readonly deleteFailure = signal<string | null>(null)
  readonly #core: ArchivedCore
  #closed = false

  constructor(core: ArchivedCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
  }

  async load(): Promise<void> {
    try {
      const result = await this.#core.request<{ threads: readonly (ArchivedThreadView & { archived: boolean })[] }>(
        'threads.list',
        { includeArchived: true },
      )
      if (this.#closed) return
      this.items.set(result.threads.filter((thread) => thread.archived))
      this.failure.set(null)
    } catch (error) {
      if (this.#closed) return
      this.items.set([])
      this.failure.set(messageOf(error))
    }
  }

  async restore(threadId: string): Promise<void> {
    if (this.busyThreadId() !== null) return
    this.busyThreadId.set(threadId)
    try {
      await this.#core.request('threads.setArchived', { threadId, archived: false })
      await this.load()
    } catch {
      /* 原版取消归档失败不弹界面：只把忙碌标记收回来，列表仍留在原样。 */
    } finally {
      if (!this.#closed) this.busyThreadId.set(null)
    }
  }

  /** 单条永久删除：成功后 true；失败把原因写进 deleteFailure 并保持 false（确认框不关）。 */
  async deleteOne(threadId: string): Promise<boolean> {
    this.busyThreadId.set(threadId)
    this.deleteFailure.set(null)
    try {
      await this.#core.request('threads.delete', { threadId })
      await this.load()
      return true
    } catch (error) {
      if (!this.#closed) this.deleteFailure.set(`删除失败：${messageOf(error)}`)
      return false
    } finally {
      if (!this.#closed) this.busyThreadId.set(null)
    }
  }

  /** 全部删除：一条失败不拦后面的，最后汇总没删掉的条数（与原版同一条规矩）。 */
  async deleteAll(): Promise<boolean> {
    const items = this.items() ?? []
    if (items.length === 0) return true
    this.deletingAll.set(true)
    this.deleteFailure.set(null)
    let failed = 0
    let firstFailure: unknown
    for (const item of items) {
      try {
        await this.#core.request('threads.delete', { threadId: item.id })
      } catch (error) {
        failed += 1
        if (firstFailure === undefined) firstFailure = error
      }
    }
    if (this.#closed) return false
    this.deletingAll.set(false)
    if (failed > 0) this.deleteFailure.set(`有 ${String(failed)} 条没能删除：${messageOf(firstFailure)}`)
    await this.load()
    return failed === 0
  }
}

export interface ArchivedPageProps {
  readonly session: ArchivedSession
  readonly workspaceNames: ReadonlyMap<string, string>
}

type PendingDeletion =
  { readonly kind: 'single'; readonly threadId: string; readonly title: string } | { readonly kind: 'all' }

interface ConfirmationCopy {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
}

export function ArchivedPage(props: ArchivedPageProps) {
  const session = props.session
  const query = signal('')
  const workspaceId = signal('all')
  const pending = signal<PendingDeletion | null>(null)

  effect(() => {
    void session.load()
  })

  const listed = () => session.items() ?? []
  const normalized = () => query().trim().toLowerCase()
  const groups = () =>
    groupByWorkspace(listed(), props.workspaceNames)
      .filter((group) => workspaceId() === 'all' || group.id === workspaceId())
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => item.title.toLowerCase().includes(normalized())),
      }))
      .filter((group) => group.items.length > 0)
  const workspaceOptions = () => [
    { value: 'all', label: '所有项目' },
    ...groupByWorkspace(listed(), props.workspaceNames).map((group) => ({
      value: group.id,
      label: group.name ?? '默认项目',
    })),
  ]

  const busy = () => session.busyThreadId() !== null || session.deletingAll()
  const deleteInProgress = () => session.deletingAll() || session.busyThreadId() !== null

  const confirmation = (): ConfirmationCopy => {
    const target = pending()
    if (target?.kind === 'all') {
      return {
        confirmLabel: '全部永久删除',
        description: `将永久删除全部 ${String(listed().length)} 个已归档聊天。此操作无法撤销。`,
        title: '永久删除全部已归档聊天',
      }
    }
    if (target?.kind === 'single') {
      return {
        confirmLabel: '永久删除',
        description: `将永久删除“${target.title}”。此操作无法撤销。`,
        title: '永久删除聊天',
      }
    }
    return { confirmLabel: '永久删除', description: '', title: '永久删除聊天' }
  }

  const confirmationDescription = () => {
    const failure = session.deleteFailure()
    const base = confirmation().description
    return failure === null ? base : `${base} ${failure}`
  }

  const requestDeleteAll = () => {
    if (pending() !== null || busy() || listed().length === 0) return
    session.deleteFailure.set(null)
    pending.set({ kind: 'all' })
  }

  const requestDeleteOne = (threadId: string, title: string) => {
    if (pending() !== null || busy()) return
    session.deleteFailure.set(null)
    pending.set({ kind: 'single', threadId, title })
  }

  const cancelDeletion = () => {
    if (busy()) return
    session.deleteFailure.set(null)
    pending.set(null)
  }

  const confirmDeletion = () => {
    const target = pending()
    if (target === null || busy()) return
    session.deleteFailure.set(null)
    if (target.kind === 'all') {
      void session.deleteAll().then((ok) => {
        if (ok) pending.set(null)
      })
    } else {
      void session.deleteOne(target.threadId).then((ok) => {
        if (ok) pending.set(null)
      })
    }
  }

  return (
    <SettingsContent testID="settings-archived" title="已归档">
      <SettingsPage>
        <SettingsGroup title="管理">
          <SettingsRow label="保留与恢复" description="归档只会将聊天移出活动列表，内容仍然保留并可随时恢复">
            <Button
              variant="dangerSoft"
              size="xs"
              testID="archived-delete-all"
              style={{ gap: 6 }}
              disabled={pending() !== null || deleteInProgress() || listed().length === 0}
              onPress={requestDeleteAll}
            >
              <Icon name="Trash2" color={color('destructive')} size={14} />
              <Text>{session.deletingAll() ? '正在删除…' : '全部删除'}</Text>
            </Button>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup title="筛选" plain>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField
                testID="archived-search"
                value={query()}
                placeholder="搜索已归档聊天"
                accessibilityLabel="搜索已归档聊天"
                leading={<Icon name="Search" color={color('muted-foreground')} size={16} />}
                onChange={(value) => query.set(value)}
              />
            </View>
            <SettingsSelect
              testID="archived-workspace"
              value={workspaceId()}
              options={workspaceOptions()}
              accessibilityLabel="项目"
              style={{ width: 'auto', minWidth: 88, maxWidth: 190 }}
              onChange={(value) => workspaceId.set(value)}
            />
          </View>
        </SettingsGroup>

        {session.failure() === null ? null : <ArchivedMessage text={session.failure() ?? ''} error />}
        {session.items() === null ? <ArchivedMessage text="正在读取已归档聊天…" /> : null}
        {session.items() !== null && listed().length === 0 ? <ArchivedMessage text="还没有已归档的聊天" /> : null}
        {session.items() !== null && listed().length > 0 && groups().length === 0 ? (
          <ArchivedMessage text="没有符合当前筛选条件的聊天" />
        ) : null}

        <View style={{ gap: 24 }}>
          <Each of={groups()} key={(group) => group.id}>
            {(group) => (
              <SettingsGroup title={`${group().name ?? '默认项目'} · ${String(group().items.length)} 个聊天`}>
                <Each of={group().items} key={(item) => item.id}>
                  {(item, index) => (
                    <ArchivedRow
                      item={item()}
                      divided={index() > 0}
                      busy={session.busyThreadId() === item().id || pending() !== null || session.deletingAll()}
                      restoring={session.busyThreadId() === item().id}
                      onRestore={() => void session.restore(item().id)}
                      onDelete={() => requestDeleteOne(item().id, item().title)}
                    />
                  )}
                </Each>
              </SettingsGroup>
            )}
          </Each>
        </View>
      </SettingsPage>

      <ConfirmDialog
        open={pending() !== null}
        testID="archived-delete-dialog"
        title={confirmation().title}
        description={confirmationDescription()}
        confirmLabel={confirmation().confirmLabel}
        destructive
        busy={deleteInProgress()}
        onClose={cancelDeletion}
        onConfirm={confirmDeletion}
      />
    </SettingsContent>
  )
}

function groupByWorkspace(
  threads: readonly ArchivedThreadView[],
  names: ReadonlyMap<string, string>,
): readonly { readonly id: string; readonly name: string | null; readonly items: readonly ArchivedThreadView[] }[] {
  const byWorkspace = new Map<string, ArchivedThreadView[]>()
  for (const thread of threads) {
    const found = byWorkspace.get(thread.workspaceId)
    if (found === undefined) byWorkspace.set(thread.workspaceId, [thread])
    else found.push(thread)
  }
  return [...byWorkspace.entries()].map(([id, items]) => ({ id, name: names.get(id) ?? null, items }))
}

function ArchivedRow(props: {
  readonly item: ArchivedThreadView
  readonly divided: boolean
  readonly busy: boolean
  readonly restoring: boolean
  readonly onRestore: () => void
  readonly onDelete: () => void
}) {
  return (
    <View
      testID={`archived-${props.item.id}`}
      style={{
        position: 'relative',
        minHeight: 54,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        paddingVertical: 10,
        paddingHorizontal: 14,
      }}
    >
      {props.divided ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 14,
            right: 14,
            height: hairline(),
            backgroundColor: color('settings-divider'),
            pointerEvents: 'none',
          }}
        />
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          style={{
            fontSize: 13,
            lineHeight: 16.9,
            fontWeight: '550',
            numberOfLines: 1,
            color: color('foreground'),
          }}
        >
          {props.item.title}
        </Text>
        <Text
          style={{
            fontSize: 11,
            lineHeight: 15.4,
            fontVariant: ['tabular-nums'],
            numberOfLines: 1,
            color: color('muted-foreground'),
          }}
        >
          {stampOf(props.item.updatedAt)}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <DeleteButton label={`永久删除 ${props.item.title}`} disabled={props.busy} onPress={props.onDelete} />
        <Button variant="soft" size="xs" style={{ gap: 6 }} disabled={props.busy} onPress={props.onRestore}>
          <Icon name="ArchiveRestore" color={color('foreground')} size={14} />
          <Text>{props.restoring ? '处理中…' : '取消归档'}</Text>
        </Button>
      </View>
    </View>
  )
}

function DeleteButton(props: { readonly label: string; readonly disabled: boolean; readonly onPress: () => void }) {
  const hovered = signal(false)
  const active = () => hovered() && !props.disabled
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      onPress={props.disabled ? undefined : props.onPress}
      onMouseEnter={() => {
        if (!props.disabled) hovered.set(true)
      }}
      onMouseLeave={() => hovered.set(false)}
      style={{
        width: 26,
        height: 26,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active() ? `color-mix(in srgb, ${color('destructive')} 10%, transparent)` : 'transparent',
        opacity: props.disabled ? 0.5 : 1,
      }}
    >
      <Icon name="Trash2" color={active() ? color('destructive') : color('muted-foreground')} size={14} />
    </View>
  )
}

function ArchivedMessage(props: { readonly text: string; readonly error?: boolean }) {
  return (
    <View
      role={props.error === true ? 'alert' : undefined}
      style={{
        minHeight: 96,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 16,
        paddingHorizontal: 14,
        borderWidth: hairline(),
        borderColor: color('settings-frame'),
        borderRadius: 10,
        backgroundColor: color('card'),
      }}
    >
      <Text
        style={{
          fontSize: 12,
          lineHeight: 18,
          textAlign: 'center',
          color: props.error === true ? color('destructive') : color('muted-foreground'),
        }}
      >
        {props.text}
      </Text>
    </View>
  )
}

function stampOf(at: number): string {
  const date = new Date(at)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hour = String(date.getHours()).padStart(2, '0')
  const minute = String(date.getMinutes()).padStart(2, '0')
  return `${String(date.getFullYear())}/${month}/${day} ${hour}:${minute}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
