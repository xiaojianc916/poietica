import {
  Button,
  ConfirmDialog,
  color,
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
 * 已归档页（照 conversation 的 archived-page.tsx 与 archived-page.css）：
 * 「管理」组一枚「全部删除」；「筛选」组搜索框 + 项目下拉；下面是按项目分组的卡，行 54 高、标题 13/550 + 时间。
 * 行尾两枚：幽灵「永久删除」与柔和「取消归档」。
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
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busyThreadId.set(null)
    }
  }

  async deleteOne(threadId: string): Promise<void> {
    this.busyThreadId.set(threadId)
    this.deleteFailure.set(null)
    try {
      await this.#core.request('threads.delete', { threadId })
      await this.load()
    } catch (error) {
      if (!this.#closed) this.deleteFailure.set(`删除失败：${messageOf(error)}`)
    } finally {
      if (!this.#closed) this.busyThreadId.set(null)
    }
  }

  /** 全部删除：一条失败不拦后面的，最后汇总没删掉的条数（与原版同一条规矩）。 */
  async deleteAll(): Promise<void> {
    const items = this.items() ?? []
    if (items.length === 0) return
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
    if (!this.#closed) {
      this.deletingAll.set(false)
      if (failed > 0) this.deleteFailure.set(`有 ${String(failed)} 条没能删除：${messageOf(firstFailure)}`)
      await this.load()
    }
  }
}

export interface ArchivedPageProps {
  readonly session: ArchivedSession
  readonly workspaceNames: ReadonlyMap<string, string>
}

type PendingDeletion =
  { readonly kind: 'single'; readonly threadId: string; readonly title: string } | { readonly kind: 'all' }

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
  const groups = () => {
    const byWorkspace = new Map<string, ArchivedThreadView[]>()
    for (const thread of listed()) {
      const found = byWorkspace.get(thread.workspaceId)
      if (found === undefined) byWorkspace.set(thread.workspaceId, [thread])
      else found.push(thread)
    }
    return [...byWorkspace.entries()]
      .filter(([id]) => workspaceId() === 'all' || id === workspaceId())
      .map(([id, items]) => ({
        id,
        name: props.workspaceNames.get(id) ?? null,
        items: items.filter((item) => item.title.toLowerCase().includes(normalized())),
      }))
      .filter((group) => group.items.length > 0)
  }
  const workspaceOptions = () => [
    { value: 'all', label: '所有项目' },
    ...[...new Set(listed().map((thread) => thread.workspaceId))].map((id) => ({
      value: id,
      label: props.workspaceNames.get(id) ?? '默认项目',
    })),
  ]

  const busy = () => session.busyThreadId() !== null || session.deletingAll()
  const confirmation = () => {
    const target = pending()
    if (target?.kind === 'all') {
      return {
        title: '永久删除全部已归档聊天',
        description: `将永久删除全部 ${String(listed().length)} 个已归档聊天。此操作无法撤销。`,
        confirmLabel: '全部永久删除',
      }
    }
    if (target?.kind === 'single') {
      return {
        title: '永久删除聊天',
        description: `将永久删除“${target.title}”。此操作无法撤销。`,
        confirmLabel: '永久删除',
      }
    }
    return { title: '永久删除聊天', description: '', confirmLabel: '永久删除' }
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
              disabled={pending() !== null || busy() || listed().length === 0}
              onPress={() => pending.set({ kind: 'all' })}
            >
              <Icon name="Trash2" color={color('destructive')} size={14} />
              <Text>{session.deletingAll() ? '正在删除…' : '全部删除'}</Text>
            </Button>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup title="筛选">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField
                testID="archived-search"
                value={query()}
                placeholder="搜索已归档聊天"
                onChange={(value) => query.set(value)}
              />
            </View>
            <SettingsSelect
              testID="archived-workspace"
              value={workspaceId()}
              options={workspaceOptions()}
              accessibilityLabel="项目"
              onChange={(value) => workspaceId.set(value)}
            />
          </View>
        </SettingsGroup>

        {session.failure() === null ? null : <Message text={session.failure() ?? ''} error />}
        {session.deleteFailure() === null ? null : <Message text={session.deleteFailure() ?? ''} error />}
        {session.items() === null ? <Message text="正在读取已归档聊天…" /> : null}
        {session.items() !== null && listed().length === 0 ? <Message text="还没有已归档的聊天" /> : null}
        {listed().length > 0 && groups().length === 0 ? <Message text="没有符合当前筛选条件的聊天" /> : null}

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
                      onRestore={() => void session.restore(item().id)}
                      onDelete={() => pending.set({ kind: 'single', threadId: item().id, title: item().title })}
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
        description={confirmation().description}
        confirmLabel={confirmation().confirmLabel}
        destructive
        onClose={() => {
          if (!busy()) {
            session.deleteFailure.set(null)
            pending.set(null)
          }
        }}
        onConfirm={() => {
          const target = pending()
          pending.set(null)
          if (target === null) return
          if (target.kind === 'all') void session.deleteAll()
          else void session.deleteOne(target.threadId)
        }}
      />
    </SettingsContent>
  )
}

function ArchivedRow(props: {
  readonly item: ArchivedThreadView
  readonly divided: boolean
  readonly busy: boolean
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
            height: 1,
            backgroundColor: color('card-divider'),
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
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>
          {stampOf(props.item.updatedAt)}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          role="button"
          accessibilityLabel={`永久删除 ${props.item.title}`}
          onPress={props.busy ? undefined : props.onDelete}
          hoverStyle={{ backgroundColor: color('control-hover') }}
          style={{ width: 26, height: 26, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="Trash2" color={color('muted-foreground')} size={14} />
        </View>
        <Button variant="soft" size="xs" disabled={props.busy} onPress={props.onRestore}>
          <Icon name="ArchiveRestore" color={color('foreground')} size={14} />
          <Text>取消归档</Text>
        </Button>
      </View>
    </View>
  )
}

function Message(props: { readonly text: string; readonly error?: boolean }) {
  return (
    <Text
      role={props.error === true ? 'alert' : undefined}
      style={{
        fontSize: 12,
        lineHeight: 18,
        color: props.error === true ? color('destructive') : color('muted-foreground'),
      }}
    >
      {props.text}
    </Text>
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
