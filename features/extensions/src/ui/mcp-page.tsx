import {
  hairline,
  Icon,
  Segmented,
  SettingsContent,
  SettingsPage,
  SettingsSelect,
  TextField,
} from '@poietica/design-system'
import { errorMessageOf } from '@poietica/foundation'
import { effect, type JSX, signal, Text, token, View } from 'nsh'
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
  Checkbox,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  Switch,
} from 'nsh-ui'
import { type McpEntry, type McpField, mcpEntryFromForm, parseMcpImport, serverNameError } from './mcp-config'

export interface McpServerView {
  readonly name: string
  readonly transport: 'stdio' | 'http' | 'sse'
  readonly enabled: boolean
  readonly config: Readonly<Record<string, unknown>>
}

export interface McpStatusView {
  readonly name: string
  readonly state: 'connecting' | 'connected' | 'failed' | 'disabled'
  readonly toolCount: number
  readonly error: string | null
}

export interface McpCore {
  request<T>(method: string, params?: unknown): Promise<T>
  on?(method: string, listener: (params: unknown) => void): () => void
}

const BUILTIN_MANAGED = ['poietica-automations']

export class McpSession {
  readonly servers = signal<readonly McpServerView[] | null>(null)
  readonly statuses = signal<readonly McpStatusView[]>([])
  readonly failure = signal<string | null>(null)
  readonly busy = signal(false)
  readonly #core: McpCore
  readonly #unsubscribes: (() => void)[] = []
  #closed = false

  constructor(core: McpCore) {
    this.#core = core
    if (core.on !== undefined) this.#unsubscribes.push(core.on('mcp.statusChanged', (next) => this.applyStatuses(next)))
  }

  dispose(): void {
    this.#closed = true
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
  }

  applyStatuses(params: unknown): void {
    const event = params as { readonly servers?: readonly McpStatusView[] }
    if (!this.#closed && Array.isArray(event.servers)) this.statuses.set(event.servers)
  }

  async load(): Promise<void> {
    try {
      const [servers, statuses] = await Promise.all([
        this.#core.request<{ servers: readonly McpServerView[] }>('mcp.list'),
        this.#core.request<{ servers: readonly McpStatusView[] }>('mcp.status'),
      ])
      if (this.#closed) return
      this.servers.set(servers.servers)
      this.statuses.set(statuses.servers)
      this.failure.set(null)
    } catch (error) {
      if (!this.#closed) this.failure.set(errorMessageOf(error))
    }
  }

  async upsert(entry: McpEntry): Promise<void> {
    this.busy.set(true)
    try {
      await this.#core.request('mcp.upsert', {
        name: entry.name,
        transport: entry.transport,
        enabled: true,
        config: entry.config,
      })
      await this.load()
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async setEnabled(server: McpServerView, enabled: boolean): Promise<void> {
    this.busy.set(true)
    try {
      await this.#core.request('mcp.upsert', { ...server, enabled })
      await this.load()
    } catch (error) {
      if (!this.#closed) this.failure.set(errorMessageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async remove(name: string): Promise<void> {
    this.busy.set(true)
    try {
      await this.#core.request('mcp.remove', { name })
      await this.load()
    } catch (error) {
      if (!this.#closed) this.failure.set(errorMessageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }
}

type CreateTab = 'form' | 'json'

const CREATE_TABS: readonly { readonly value: CreateTab; readonly label: string }[] = [
  { value: 'form', label: '表单' },
  { value: 'json', label: 'JSON' },
]

export function McpPage(props: { readonly session: McpSession }) {
  const session = props.session
  const query = signal('')
  const creating = signal<CreateTab | null>(null)
  const removing = signal<string | null>(null)

  effect(() => {
    void session.load()
  })

  const servers = () => session.servers() ?? []
  const needle = () => query().trim().toLowerCase()
  const shown = () => servers().filter((server) => needle() === '' || server.name.toLowerCase().includes(needle()))

  return (
    <SettingsContent
      testID="settings-mcp"
      title="MCP"
      overlay={creating() === null ? undefined : <CreateBack onBack={() => creating.set(null)} />}
    >
      {creating() === null ? (
        <SettingsPage>
          <McpToolbar
            count={servers().length}
            query={query()}
            onQuery={({ value }) => query.set(value)}
            onImport={() => creating.set('json')}
            onRefresh={() => void session.load()}
            onNew={() => creating.set('form')}
          />

          {session.failure() === null ? null : (
            <Text role="alert" style={{ fontSize: 12, lineHeight: 17.4, color: token('destructive') }}>
              {session.failure()}
            </Text>
          )}

          <McpInstalled
            loaded={() => session.servers() !== null}
            shown={shown}
            filtered={() => needle() !== ''}
            statuses={() => session.statuses()}
            busy={() => session.busy()}
            onNew={() => creating.set('form')}
            onImport={() => creating.set('json')}
            onToggle={(server, enabled) => void session.setEnabled(server, enabled)}
            onRemove={(name) => removing.set(name)}
          />
        </SettingsPage>
      ) : (
        <CreatePanel
          tab={creating() ?? 'form'}
          busy={session.busy()}
          failure={session.failure()}
          onTab={(tab) => creating.set(tab)}
          onClose={() => creating.set(null)}
          onSubmit={async (entries) => {
            for (const entry of entries) await session.upsert(entry)
            creating.set(null)
          }}
        />
      )}

      <AlertDialog
        open={removing() !== null}
        onOpenChange={({ open, reason }) => {
          if (!open && reason !== 'select') removing.set(null)
        }}
      >
        <AlertDialogContent testID="mcp-remove-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{`删除 ${removing() ?? ''}？`}</AlertDialogTitle>
            <AlertDialogDescription>
              仅删除这台服务器的用户配置，不删除程序文件。已有会话的调用可能失效；此操作不能从界面撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => removing.set(null)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              variant="destructive"
              onPress={() => {
                const name = removing()
                removing.set(null)
                if (name !== null) void session.remove(name)
              }}
            >
              删除配置
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsContent>
  )
}

function McpToolbar(props: {
  readonly count: number
  readonly query: string
  readonly onQuery: (event: { value: string }) => void
  readonly onImport: () => void
  readonly onRefresh: () => void
  readonly onNew: () => void
}) {
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <ScopePill />
        <View style={{ width: hairline(), height: 16, backgroundColor: token('settings-divider') }} />
        <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
          {`MCP ${String(props.count)}`}
        </Text>
        <View style={{ flex: 1, minWidth: 0 }}>
          <TextField
            testID="mcp-search"
            value={props.query}
            placeholder="过滤已装的 MCP 服务器"
            onChange={props.onQuery}
          />
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>已安装</Text>
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          accessibilityLabel="导入 JSON"
          onPress={props.onImport}
          hoverStyle={{ backgroundColor: token('control-hover') }}
          style={{
            width: 26,
            height: 26,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="Download" color={token('muted-foreground')} size={14} />
        </Button>
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          accessibilityLabel="刷新"
          onPress={props.onRefresh}
          hoverStyle={{ backgroundColor: token('control-hover') }}
          style={{
            width: 26,
            height: 26,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="RotateCw" color={token('muted-foreground')} size={14} />
        </Button>
        <Button variant="secondary" size="sm" testID="mcp-new" onPress={props.onNew}>
          <Icon name="Plus" color={token('foreground')} size={14} />
          新建
        </Button>
      </View>
    </>
  )
}

function McpInstalled(props: {
  readonly loaded: () => boolean
  readonly shown: () => readonly McpServerView[]
  readonly filtered: () => boolean
  readonly statuses: () => readonly McpStatusView[]
  readonly busy: () => boolean
  readonly onNew: () => void
  readonly onImport: () => void
  readonly onToggle: (server: McpServerView, enabled: boolean) => void
  readonly onRemove: (name: string) => void
}) {
  return (
    <>
      {props.loaded() ? null : (
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>正在读取 MCP 配置…</Text>
      )}
      {props.loaded() && props.shown().length === 0 ? (
        <EmptyState
          title={props.filtered() ? '没有匹配的 MCP 服务器' : '尚未安装 MCP 服务器'}
          detail={props.filtered() ? '试试其他名称，或清空搜索。' : '手动新建服务器，或导入已有配置。'}
          onNew={props.filtered() ? undefined : props.onNew}
          onImport={props.filtered() ? undefined : props.onImport}
        />
      ) : null}
      {props.shown().length === 0 ? null : (
        <View style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
          <Each of={props.shown()} key={(server) => server.name}>
            {(server) => (
              <ServerCard
                server={server()}
                live={
                  server().enabled &&
                  props.statuses().find((state) => state.name === server().name)?.state === 'connected'
                }
                busy={props.busy()}
                removable={!BUILTIN_MANAGED.includes(server().name)}
                onToggle={({ checked }) => props.onToggle(server(), checked)}
                onRemove={() => props.onRemove(server().name)}
              />
            )}
          </Each>
        </View>
      )}
    </>
  )
}

function ServerCard(props: {
  readonly server: McpServerView
  readonly live: boolean
  readonly busy: boolean
  readonly removable: boolean
  readonly onToggle: (event: { checked: boolean }) => void
  readonly onRemove: () => void
}) {
  const description = (): string => `个人 · ${props.server.enabled ? '已启用 · 连接状态由会话确认' : '已停用'}`
  return (
    <View
      testID={`mcp-card-${props.server.name}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 12,
        paddingHorizontal: 12,
        borderWidth: hairline(),
        borderColor: token('card-frame'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('card'),
      }}
    >
      <View style={{ width: 30, height: 30 }}>
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: token('divider'),
          }}
        >
          <Icon name="Plug" color={token('muted-foreground')} size={14} />
        </View>
        <View
          style={{
            position: 'absolute',
            right: -1,
            bottom: -1,
            width: 8,
            height: 8,
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
            borderWidth: 1,
            borderColor: token('card'),
            backgroundColor: props.live ? token('success') : token('placeholder'),
          }}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          style={{
            fontSize: 13,
            lineHeight: 16.9,
            fontWeight: '550',
            numberOfLines: 1,
            color: token('foreground'),
          }}
        >
          {props.server.name}
        </Text>
        <Text style={{ fontSize: 11, lineHeight: 15.4, numberOfLines: 1, color: token('muted-foreground') }}>
          {description()}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {props.removable ? (
          <Button variant="destructive" size="xs" disabled={props.busy} onPress={props.onRemove}>
            删除
          </Button>
        ) : null}
        <Switch
          testID={`mcp-enabled-${props.server.name}`}
          size="sm"
          checked={props.server.enabled}
          disabled={props.busy}
          accessibilityLabel={`启用 ${props.server.name}`}
          onChange={props.onToggle}
        />
      </View>
    </View>
  )
}

function EmptyState(props: {
  readonly title: string
  readonly detail: string
  readonly onNew?: (() => void) | undefined
  readonly onImport?: (() => void) | undefined
}) {
  return (
    <View
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingVertical: 48,
        paddingHorizontal: 24,
        borderWidth: hairline(),
        borderColor: token('card-frame'),
        borderRadius: token('radius-xl'),
        borderCurve: 'continuous',
      }}
    >
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '600', color: token('foreground') }}>{props.title}</Text>
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>{props.detail}</Text>
      {props.onNew === undefined || props.onImport === undefined ? null : (
        <View style={{ marginTop: 8, flexDirection: 'row', gap: 8 }}>
          <Button variant="default" size="sm" onPress={props.onNew}>
            <Icon name="Plus" color={token('primary-foreground')} size={14} />
            新建 MCP 服务器
          </Button>
          <Button variant="secondary" size="sm" onPress={props.onImport}>
            <Icon name="Download" color={token('foreground')} size={14} />
            导入
          </Button>
        </View>
      )}
    </View>
  )
}

function ScopePill() {
  return (
    <DropdownMenu
      trigger={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          accessibilityLabel="作用域"
          style={{
            height: 26,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 8,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            backgroundColor: token('divider'),
          }}
        >
          <Icon name="Monitor" color={token('muted-foreground')} size={13} />
          用户
          <Icon name="ChevronDown" color={token('muted-foreground')} size={13} />
        </Button>
      }
    >
      <DropdownMenuRadioGroup value="user" onChange={() => undefined}>
        <DropdownMenuRadioItem value="user">
          <Icon name="Monitor" color={token('muted-foreground')} size={14} />
          用户
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuItem disabled>工作区</DropdownMenuItem>
      <DropdownMenuItem disabled>当前仅支持用户作用域</DropdownMenuItem>
    </DropdownMenu>
  )
}

function CreateBack(props: { readonly onBack: () => void }) {
  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 1,
        alignItems: 'center',
        paddingTop: 24,
      }}
    >
      <View
        style={{
          width: '100%',
          maxWidth: 720,
          paddingHorizontal: 32,
          flexDirection: 'row',
          justifyContent: 'flex-end',
        }}
      >
        <Button
          variant="ghost"
          size="sm"
          testID="mcp-create-back"
          accessibilityLabel="返回 MCP 服务器列表"
          class="gap-1.5 px-2 py-0 font-normal"
          hoverStyle={{ backgroundColor: token('control-hover') }}
          style={{
            height: 30,
            gap: 6,
            paddingHorizontal: 8,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
          }}
          onPress={props.onBack}
        >
          <Icon name="ArrowLeft" color={token('muted-foreground')} size={14} />
          返回
        </Button>
      </View>
    </View>
  )
}

function CreatePanel(props: {
  readonly tab: CreateTab
  readonly busy: boolean
  readonly failure: string | null
  readonly onTab: (tab: CreateTab) => void
  readonly onClose: () => void
  readonly onSubmit: (entries: readonly McpEntry[]) => Promise<void>
}) {
  return (
    <View testID="mcp-create" style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ fontSize: 19, lineHeight: 23.75, fontWeight: '640', color: token('foreground') }}>
            新建 MCP 服务器
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('muted-foreground') }}>
            填写新的 MCP 配置，保存后返回列表。
          </Text>
        </View>
        <Segmented
          testID="mcp-create-mode"
          value={props.tab}
          options={CREATE_TABS}
          itemTestID={(value) => `mcp-create-mode-${value}`}
          onChange={({ value }) => props.onTab(value)}
        />
      </View>
      {props.tab === 'form' ? (
        <McpForm busy={props.busy} failure={props.failure} onClose={props.onClose} onSubmit={props.onSubmit} />
      ) : (
        <McpJson busy={props.busy} failure={props.failure} onClose={props.onClose} onSubmit={props.onSubmit} />
      )}
    </View>
  )
}

const TRANSPORTS = [
  { value: 'stdio', label: 'stdio（本地命令）' },
  { value: 'http', label: 'HTTP（远程）' },
  { value: 'sse', label: 'SSE' },
] as const

function McpForm(props: {
  readonly busy: boolean
  readonly failure: string | null
  readonly onClose: () => void
  readonly onSubmit: (entries: readonly McpEntry[]) => Promise<void>
}) {
  const name = signal('')
  const transport = signal<'stdio' | 'http' | 'sse'>('stdio')
  const command = signal('')
  const args = signal('[]')
  const url = signal('')
  const envOpen = signal(false)
  const env = signal('{}')
  const error = signal<{ readonly message: string; readonly field: McpField | null } | null>(null)

  const submit = () => {
    const fields: Record<string, string> = {
      name: name(),
      transport: transport(),
      command: command(),
      args: args(),
      url: url(),
      env: env(),
    }
    const validated = mcpEntryFromForm(fields)
    if (!validated.ok) {
      error.set({ message: validated.message, field: validated.field ?? null })
      return
    }
    error.set(null)
    void props.onSubmit([validated.value]).catch((cause: unknown) => {
      error.set({ message: cause instanceof Error ? cause.message : '配置无效。', field: null })
    })
  }

  const nameError = () => (name() === '' ? null : serverNameError(name()))
  const banner = () =>
    props.failure ?? (error() !== null && error()?.field === null ? (error()?.message ?? null) : null)
  const canSave = () =>
    name() !== '' && nameError() === null && (transport() === 'stdio' ? command() !== '' : url() !== '')

  return (
    <View testID="mcp-form" style={{ gap: 10 }}>
      <Field label="名称" error={nameError() ?? undefined}>
        <TextField
          testID="mcp-form-name"
          value={name()}
          placeholder="my-mcp-server"
          onChange={({ value }) => name.set(value)}
        />
      </Field>
      <Field label="类型">
        <SettingsSelect
          testID="mcp-form-transport"
          value={transport()}
          options={TRANSPORTS}
          accessibilityLabel="类型"
          onChange={({ value }) => transport.set(value as 'stdio' | 'http' | 'sse')}
        />
      </Field>
      {transport() === 'stdio' ? (
        <>
          <Field label="命令">
            <TextField
              testID="mcp-form-command"
              value={command()}
              placeholder="npx"
              onChange={({ value }) => command.set(value)}
            />
          </Field>
          <Field label="参数（JSON 字符串数组）">
            <TextField
              testID="mcp-form-args"
              value={args()}
              placeholder='["-y", "@modelcontextprotocol/server-memory"]'
              onChange={({ value }) => args.set(value)}
            />
          </Field>
        </>
      ) : (
        <Field label="服务器 URL">
          <TextField
            testID="mcp-form-url"
            value={url()}
            placeholder="https://example.com/mcp"
            onChange={({ value }) => url.set(value)}
          />
        </Field>
      )}
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        accessibilityLabel="环境变量（可选）"
        onPress={() => envOpen.set(!envOpen())}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <View style={{ rotate: envOpen() ? 0 : -90 }}>
          <Icon name="ChevronDown" color={token('muted-foreground')} size={13} />
        </View>
        环境变量（可选）
      </Button>
      {envOpen() ? (
        <TextField
          testID="mcp-form-env"
          value={env()}
          placeholder={'{\n  "MY_API_KEY": "your-key"\n}'}
          onChange={({ value }) => env.set(value)}
        />
      ) : null}

      {banner() === null ? null : (
        <Text role="alert" style={{ fontSize: 12, lineHeight: 17.4, color: token('destructive') }}>
          {banner() ?? ''}
        </Text>
      )}

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button variant="secondary" size="sm" disabled={props.busy || !canSave()} onPress={submit}>
          {props.busy ? '保存中…' : '保存'}
        </Button>
        <Button variant="ghost" size="sm" disabled={props.busy} onPress={props.onClose}>
          取消
        </Button>
      </View>
    </View>
  )
}

function McpJson(props: {
  readonly busy: boolean
  readonly failure: string | null
  readonly onClose: () => void
  readonly onSubmit: (entries: readonly McpEntry[]) => Promise<void>
}) {
  const text = signal('')
  const selected = signal<ReadonlySet<string>>(new Set())
  const error = signal<string | null>(null)

  const parsed = () => (text().trim() === '' ? null : parseMcpImport(text()))
  const entries = () => {
    const result = parsed()
    return result?.ok === true ? result.value : []
  }
  const parseError = () => {
    const result = parsed()
    return result !== null && !result.ok ? result.message : null
  }

  const toggle = (entryName: string, checked: boolean) => {
    const next = new Set(selected())
    if (checked) next.add(entryName)
    else next.delete(entryName)
    selected.set(next)
  }

  const save = () => {
    error.set(null)
    const items = entries().filter((entry) => selected().has(entry.name))
    void props.onSubmit(items).catch((cause: unknown) => {
      error.set(cause instanceof Error ? cause.message : '配置无效。')
    })
  }

  return (
    <View testID="mcp-json" style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>作用域</Text>
        <ScopePill />
      </View>
      <Field label="完整配置">
        <TextField
          testID="mcp-json-text"
          multiline
          value={text()}
          placeholder={'{\n  "my-mcp-server": {\n    "type": "stdio",\n    "command": "",\n    "args": []\n  }\n}'}
          style={{ minHeight: 220 }}
          onChange={({ value }) => {
            text.set(value)
            selected.set(new Set())
            error.set(null)
          }}
        />
      </Field>
      <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('muted-foreground') }}>
        {'支持直接粘贴 {"server-name": {...}} 或 {"mcpServers": {"server-name": {...}}}。'}
      </Text>
      {parseError() === null ? null : (
        <Text role="alert" style={{ fontSize: 12, lineHeight: 17.4, color: token('destructive') }}>
          {parseError() ?? ''}
        </Text>
      )}
      {entries().length === 0 ? null : (
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
            {`选择要导入的服务器（${String(selected().size)}/${String(entries().length)}）`}
          </Text>
          <CheckRow
            label="全选"
            checked={selected().size === entries().length}
            onChange={(checked) => selected.set(new Set(checked ? entries().map((entry) => entry.name) : []))}
          />
          <Each of={entries()} key={(entry) => entry.name}>
            {(entry) => (
              <CheckRow
                label={entry().name}
                checked={selected().has(entry().name)}
                onChange={(checked) => toggle(entry().name, checked)}
              />
            )}
          </Each>
        </View>
      )}
      {error() === null && props.failure === null ? null : (
        <Text role="alert" style={{ fontSize: 12, lineHeight: 17.4, color: token('destructive') }}>
          {error() ?? props.failure ?? ''}
        </Text>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button
          variant="secondary"
          size="sm"
          disabled={props.busy || selected().size === 0 || parseError() !== null}
          onPress={save}
        >
          {props.busy ? '保存中…' : '保存'}
        </Button>
        <Button variant="ghost" size="sm" disabled={props.busy} onPress={props.onClose}>
          取消
        </Button>
      </View>
    </View>
  )
}

function CheckRow(props: {
  readonly label: string
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
}) {
  return (
    <Checkbox
      checked={props.checked}
      onChange={(event) => props.onChange(event.checked)}
      accessibilityLabel={props.label}
      class="flex-row items-center gap-2 px-1.5 hover:bg-control-hover"
      style={{ height: 26, borderRadius: token('radius-md'), borderCurve: 'continuous' }}
      indicatorClass="items-center justify-center"
      indicatorStyle={{
        width: 14,
        height: 14,
        borderRadius: token('radius-sm'),
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: props.checked ? token('primary') : token('input-border'),
        backgroundColor: props.checked ? token('primary') : 'transparent',
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>{props.label}</Text>
    </Checkbox>
  )
}

function Field(props: { readonly label: string; readonly error?: string | undefined; readonly children: JSX.Element }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>{props.label}</Text>
      {props.children}
      {props.error === undefined ? null : (
        <Text role="alert" style={{ fontSize: 11, lineHeight: 15.4, color: token('destructive') }}>
          {props.error}
        </Text>
      )}
    </View>
  )
}
