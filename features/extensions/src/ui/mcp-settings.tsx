import {
  Button,
  CjkText,
  ConfirmationDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  SegmentedControl,
  type SegmentedOption,
  Switch,
  Textarea,
} from '@poietica/design-system'
import { Check, ChevronDown, Download, Monitor, Plus, RotateCw, Search } from 'lucide-react'
import { type FormEvent, type ReactElement, useCallback, useEffect, useId, useRef, useState } from 'react'
import type { McpCatalogEntry, McpServerInfo, McpStatus } from '../contract'
import type { ExtensionsApi } from './api'
import { builtinServerRows, groupRows, matches, registryServerRows } from './catalog'
import { CatalogGrid } from './catalog-grid'
import { type McpEntry, type McpField, mcpEntryFromForm, parseMcpImport, serverNameError } from './mcp-config'
import { PluginGlyph } from './plugin-glyph'

import './mcp-settings.css'

/* DOM、类名、文案、图标、两副面孔与导入勾选照 legacy；数据来源换成 extensions 契约（mcp.*）。与新契约的差距（待决 Q23）：契约
 * McpServerInfo 只有 name / transport / enabled / config，卡片的说明行因此只有「个人」这一种来源，绿点改读会话报回来的连接状态。 */

type CreateTab = 'form' | 'json'

const CREATE_MODES = [
  { value: 'form', label: '表单' },
  { value: 'json', label: 'JSON' },
] as const satisfies readonly SegmentedOption<CreateTab>[]

type McpTransport = 'stdio' | 'http' | 'sse'

const TRANSPORT_MODES = [
  { value: 'stdio', label: 'stdio（本地命令）' },
  { value: 'http', label: 'HTTP（远程）' },
  { value: 'sse', label: 'SSE' },
] as const satisfies readonly SegmentedOption<McpTransport>[]

/* 本应用自己托管的内置服务器：自动化引擎。它写进同一份 mcp.json，但删了等于把应用的核心能力拆了，所以不允许删除。 */
const BUILTIN_MANAGED_SERVERS = ['poietica-automations'] as const

/**
 * 安装正文 → 契约的 transport 那一格。精选那 6 条只有 url / command 两种写法，
 * 而目录来的条目**自己带 type**（它可能是 sse），所以先认 `type` 再退回按 url 判。
 */
function transportOfBody(body: Record<string, unknown>): McpTransport {
  const declared = body.type

  if (declared === 'stdio' || declared === 'http' || declared === 'sse') {
    return declared
  }

  return body.url === undefined ? 'stdio' : 'http'
}

export function McpSettingsPage({ api }: { readonly api: ExtensionsApi }) {
  /* 进入设置时已经预取过配置与状态：先画缓存里那一份，挂载后的 reload 在后台刷新。 */
  const seeded = api.mcp.peek()
  const [servers, setServers] = useState<readonly McpServerInfo[]>(seeded.servers ?? [])
  const [statuses, setStatuses] = useState<readonly McpStatus[]>(seeded.statuses ?? [])
  const [loaded, setLoaded] = useState(seeded.servers !== undefined)
  const [failure, setFailure] = useState<string | null>(null)
  const [needle, setNeedle] = useState('')
  const [tab, setTab] = useState<CreateTab | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /* 在线目录：只在用户真的搜了之后才去取（起页面时就发请求既慢又没必要），失败单独记一格 ——
   * 「取不到目录」与「没有结果」对用户是两件事。 */
  const [registry, setRegistry] = useState<readonly McpCatalogEntry[]>([])
  const [registryBusy, setRegistryBusy] = useState(false)
  const [registryFailure, setRegistryFailure] = useState<string | null>(null)

  const report = useCallback((cause: unknown): void => {
    setFailure(cause instanceof Error ? cause.message : String(cause))
  }, [])

  /* `silent`：已有可画的数据（首屏缓存）时后台刷新，不把整页按成 busy。 */
  const reload = useCallback(
    (silent = false) => {
      if (!silent) setBusy(true)
      return Promise.all([api.mcp.list(), api.mcp.status()]).then(
        ([rows, states]) => {
          setServers(rows)
          setStatuses(states)
          setFailure(null)
          setLoaded(true)
          setBusy(false)
        },
        (cause: unknown) => {
          report(cause)
          setLoaded(true)
          setBusy(false)
        },
      )
    },
    [api, report],
  )

  useEffect(() => {
    /* 挂载后的这一趟是「补新鲜」：有缓存时屏幕已经画出来了，没有时下面的文案自己会说正在读。 */
    void reload(true)
    return api.mcp.onStatusChanged(setStatuses).dispose
  }, [api, reload])

  /*
   * 在线目录检索要人去点（或按回车）：每一次都对外发网络请求，跟着输入框逐字发就是自己打自己。
   * 查询词变了不清旧结果 —— 搜索是「换一批」，不是「先清空」，否则按下去到回来之间屏幕会闪一下。
   */
  const searchRegistry = useCallback(
    (keyword: string) => {
      const query = keyword.trim()

      if (query === '') {
        setRegistry([])
        setRegistryFailure(null)

        return
      }

      setRegistryBusy(true)

      void api.mcp.catalog(query).then(
        (entries) => {
          setRegistry(entries)
          setRegistryFailure(null)
          setRegistryBusy(false)
        },
        (cause: unknown) => {
          /* 失败时留住上一批结果，只把原因说出来。 */
          setRegistryFailure(cause instanceof Error ? cause.message : String(cause))
          setRegistryBusy(false)
        },
      )
    },
    [api],
  )

  /* 新契约只有幂等的 mcp.upsert（没有「新增 / 更新」的意图位，见 Q21），所以新建走的就是它：同名即更新。 */
  const upsert = useCallback(
    (entry: McpEntry): Promise<void> => {
      setBusy(true)
      return api.mcp.upsert({ name: entry.name, transport: entry.transport, enabled: true, config: entry.config }).then(
        () => reload(),
        (cause: unknown) => {
          setBusy(false)
          report(cause)
          throw cause
        },
      )
    },
    [api, reload, report],
  )

  if (tab !== null) {
    return (
      <McpCreatePage busy={busy} failure={failure} initialTab={tab} onClose={() => setTab(null)} onUpsert={upsert} />
    )
  }

  const query = needle.trim()
  const installedServers = servers.filter((server) => matches(query, server.name, '个人 用户'))
  /* 目录条目重名时靠它让开（omp 的 -2 / -3 规矩），判据与界面同源：已解析的那张表。 */
  const takenNames = new Set(servers.map((server) => server.name))

  return (
    <section aria-label="MCP 服务器管理" className="mcp">
      <div className="mcp__filter">
        <ScopePill />
        <span aria-hidden="true" className="mcp__divider" />
        <span className="mcp__count">
          MCP <span className="mcp__muted">{servers.length}</span>
        </span>
        {/* 过滤已装的那一份是**逐字**的（本地、免费）；去在线目录搜要按回车/点按钮 —— 那是对外请求。 */}
        <form
          className="mcp__search"
          onSubmit={(event) => {
            event.preventDefault()
            searchRegistry(needle)
          }}
        >
          <Search aria-hidden="true" />
          <Input
            aria-label="搜索 MCP 服务器"
            onChange={(event) => setNeedle(event.target.value)}
            placeholder="过滤已装；回车去在线目录搜"
            type="search"
            value={needle}
            variant="bare"
          />
          <button className="mcp__text-btn text-[12px]" disabled={registryBusy} type="submit">
            {registryBusy ? '搜索中…' : '在线搜索'}
          </button>
        </form>
      </div>

      <div className="mcp__installed">
        <span className="mcp__count">已安装</span>
        <div className="mcp__toolbar">
          <button aria-label="导入 JSON" className="mcp__icon-btn" onClick={() => setTab('json')} type="button">
            <Download aria-hidden="true" />
          </button>
          <button
            aria-label="刷新"
            className="mcp__icon-btn"
            disabled={busy}
            onClick={() => void reload()}
            type="button"
          >
            <span className={busy ? 'mcp__spin' : undefined}>
              <RotateCw aria-hidden="true" />
            </span>
          </button>
          <Button disabled={busy} onClick={() => setTab('form')} size="sm" type="button" variant="soft">
            <Plus aria-hidden="true" />
            新建
          </Button>
        </div>
      </div>

      {failure === null ? null : (
        <p className="mcp__error" role="alert">
          {failure}
        </p>
      )}

      <InstalledServers
        busy={busy}
        installed={installedServers}
        loaded={loaded}
        onImport={() => setTab('json')}
        onNew={() => setTab('form')}
        onRemove={setRemoving}
        onToggle={(server, enabled) => {
          void api.mcp.upsert({ ...server, enabled }).then(() => reload(), report)
        }}
        query={query}
        statuses={statuses}
      />

      {registryFailure === null ? null : (
        <p className="mcp__error" role="alert">
          在线目录取不到：{registryFailure}
        </p>
      )}

      <CatalogGrid
        action={{
          install: (name, body) => {
            void upsert({
              name,
              transport: transportOfBody(body),
              config: body,
            }).catch(() => undefined)
          },
        }}
        groups={groupRows([...builtinServerRows(servers, query), ...registryServerRows(registry, servers)])}
        taken={takenNames}
      />

      <ConfirmationDialog
        busy={busy}
        confirmLabel="删除配置"
        description={
          failure ?? '仅删除这台服务器的用户配置，不删除程序文件。已有会话的调用可能失效；此操作不能从界面撤销。'
        }
        destructive
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const name = removing

          if (name === null) {
            return
          }

          setBusy(true)
          void api.mcp.remove(name).then(
            () => {
              setRemoving(null)
              void reload()
            },
            (cause: unknown) => {
              setBusy(false)
              report(cause)
            },
          )
        }}
        open={removing !== null}
        title={`删除 ${removing ?? ''}？`}
      />
    </section>
  )
}

/* 只有「用户」能点：工作区后端不存在，画出分组与置灰行只是为了与设计稿同形。 */
function ScopePill() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="mcp__scope">
        <Monitor aria-hidden="true" />
        用户
        <ChevronDown aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="mcp__scope-menu">
        <DropdownMenuItem onClick={() => undefined}>
          <Monitor aria-hidden="true" />
          用户
          <Check aria-hidden="true" />
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>
          <span className="mcp__muted">工作区</span>
        </DropdownMenuItem>
        <DropdownMenuItem disabled>当前仅支持用户作用域</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* 已装列表的四种面孔：读配置、没有匹配、一台都没有、正常一排卡片。抽成一块，主页面只管工具栏与目录。 */
function InstalledServers({
  busy,
  installed,
  loaded,
  onImport,
  onNew,
  onRemove,
  onToggle,
  query,
  statuses,
}: {
  readonly busy: boolean
  readonly installed: readonly McpServerInfo[]
  readonly loaded: boolean
  readonly onImport: () => void
  readonly onNew: () => void
  readonly onRemove: (name: string) => void
  readonly onToggle: (server: McpServerInfo, enabled: boolean) => void
  readonly query: string
  readonly statuses: readonly McpStatus[]
}): ReactElement {
  if (!loaded) {
    return (
      <p className="mcp__muted" role="status">
        正在读取 MCP 配置…
      </p>
    )
  }

  if (installed.length === 0) {
    return query === '' ? (
      <div className="mcp__empty">
        <strong>尚未安装 MCP 服务器</strong>
        <p>手动新建服务器，或导入已有配置。</p>
        <div className="mcp__empty-actions">
          <button className="mcp__primary mcp__primary--lg" onClick={onNew} type="button">
            <Plus aria-hidden="true" />
            新建 MCP 服务器
          </button>
          <button className="mcp__outline" onClick={onImport} type="button">
            <Download aria-hidden="true" />
            导入
          </button>
        </div>
      </div>
    ) : (
      <div className="mcp__empty">
        <strong>没有匹配的 MCP 服务器</strong>
        <p>试试其他名称，或清空搜索。</p>
      </div>
    )
  }

  return (
    <ul className="mcp__cards">
      {installed.map((server) => (
        <ServerCard
          busy={busy}
          key={server.name}
          live={server.enabled && statuses.find((state) => state.name === server.name)?.state === 'connected'}
          onRemove={() => onRemove(server.name)}
          onToggle={(enabled) => onToggle(server, enabled)}
          removable={!BUILTIN_MANAGED_SERVERS.includes(server.name as (typeof BUILTIN_MANAGED_SERVERS)[number])}
          server={server}
        />
      ))}
    </ul>
  )
}

function ServerCard({
  busy,
  live,
  onRemove,
  onToggle,
  removable,
  server,
}: {
  readonly busy: boolean
  readonly live: boolean
  readonly onRemove: () => void
  readonly onToggle: (enabled: boolean) => void
  readonly removable?: boolean
  readonly server: McpServerInfo
}) {
  const description = `个人 · ${server.enabled ? '已启用 · 连接状态由会话确认' : '已停用'}`

  return (
    <li className="mcp-card">
      <span className="mcp-card__icon">
        <PluginGlyph displayName={server.name} id={server.name} />
        <i aria-hidden="true" className="mcp-card__dot" data-live={live ? 'true' : 'false'} />
      </span>
      <div className="mcp-card__copy">
        <strong>{server.name}</strong>
        <span>{description}</span>
      </div>
      <div className="mcp-card__actions">
        {removable === true ? (
          <Button disabled={busy} onClick={onRemove} size="xs" type="button" variant="dangerSoft">
            删除
          </Button>
        ) : null}
        <Switch
          aria-label={`启用 ${server.name}`}
          checked={server.enabled}
          disabled={busy}
          onCheckedChange={onToggle}
          size="sm"
        />
      </div>
    </li>
  )
}

function McpCreatePage({
  busy,
  failure,
  initialTab,
  onClose,
  onUpsert,
}: {
  readonly busy: boolean
  readonly failure: string | null
  readonly initialTab: CreateTab
  readonly onClose: () => void
  readonly onUpsert: (entry: McpEntry) => Promise<void>
}) {
  const [tab, setTab] = useState<CreateTab>(initialTab)

  return (
    <section aria-label="新建 MCP 服务器" className="mcp">
      <div className="mcp-create__head">
        <div className="mcp-create__title">
          <nav aria-label="面包屑" className="mcp-breadcrumb">
            <button className="mcp-breadcrumb__link" onClick={onClose} type="button">
              MCP 服务器
            </button>
            <span aria-hidden="true" className="mcp-breadcrumb__separator">
              ›
            </span>
            <span className="mcp-breadcrumb__current">新建 MCP 服务器</span>
          </nav>
          <div>
            <h1 className="mcp__title">
              <CjkText>新建 MCP 服务器</CjkText>
            </h1>
            <p className="mcp__muted">填写新的 MCP 配置，保存后返回列表。</p>
          </div>
        </div>
        <SegmentedControl
          label="编辑方式"
          name="mcp-create-mode"
          onValueChange={setTab}
          options={CREATE_MODES}
          value={tab}
        />
      </div>
      {tab === 'form' ? (
        <McpFormPage busy={busy} failure={failure} onClose={onClose} onUpsert={onUpsert} />
      ) : (
        <McpJsonPage busy={busy} failure={failure} onClose={onClose} onUpsert={onUpsert} />
      )}
    </section>
  )
}

const EMPTY_ENTRY: McpEntry = { name: '', transport: 'stdio', config: { command: '', args: [] } }

export function McpFormPage({
  busy,
  failure,
  onClose,
  onUpsert,
}: {
  readonly busy: boolean
  readonly failure: string | null
  readonly onClose: () => void
  readonly onUpsert: (entry: McpEntry) => Promise<void>
}) {
  const form = useRef<HTMLFormElement>(null)
  /* 字段位有值时红字画在那一格旁边，没值时落到底部横幅（导入解析、Core 回报这类指认不出一格的失败）。 */
  const [error, setError] = useState<{ readonly message: string; readonly field: McpField | null } | null>(null)
  const [valid, setValid] = useState(false)

  const checkValid = () => {
    const element = form.current

    if (element === null) {
      setValid(false)
      return
    }

    const fields = new FormData(element)
    const text = (key: string) => {
      const value = fields.get(key)
      return typeof value === 'string' ? value.trim() : ''
    }
    const transport = text('transport') || 'stdio'
    const name = text('name')
    const nameError = name === '' ? null : serverNameError(name)
    /* 名称不合法时保存键置灰，同时把原因贴到那一格 —— 只置灰不给理由，人只会以为界面坏了。 */
    setError(nameError === null ? null : { message: nameError, field: 'name' })
    setValid(nameError === null && name !== '' && (transport === 'stdio' ? text('command') !== '' : text('url') !== ''))
  }
  useEffect(checkValid, [])

  const submit = (event: FormEvent) => {
    event.preventDefault()

    if (busy || form.current === null) {
      return
    }

    const fields: Record<string, string> = {}

    for (const [name, value] of new FormData(form.current)) {
      if (typeof value === 'string') {
        fields[name] = value
      }
    }

    const validated = mcpEntryFromForm(fields)
    if (!validated.ok) {
      setError({ message: validated.message, field: validated.field ?? null })
      return
    }
    setError(null)
    void onUpsert(validated.value).then(onClose, (cause: unknown) => {
      setError({ message: cause instanceof Error ? cause.message : '配置无效。', field: null })
    })
  }

  const fieldError = error !== null && error.field !== null ? { field: error.field, message: error.message } : null
  /* 已经贴在某一格旁边的错误不再在底部重复一遍；Core 的失败与 `failure` 仍走底部。 */
  const banner = failure ?? (error !== null && error.field === null ? error.message : null)

  return (
    <form className="mcp-create__card" onChange={checkValid} onSubmit={submit} ref={form}>
      <fieldset disabled={busy}>
        <McpFields entry={EMPTY_ENTRY} error={fieldError} />
        {banner === null ? null : (
          <p className="mcp__error" role="alert">
            {banner}
          </p>
        )}
        <div className="mcp-create__footer">
          <Button disabled={busy || !valid} type="submit" variant="soft">
            {busy ? '保存中…' : '保存'}
          </Button>
          <button className="mcp__text-btn" disabled={busy} onClick={onClose} type="button">
            取消
          </button>
        </div>
      </fieldset>
    </form>
  )
}

function McpJsonPage({
  busy,
  failure,
  onClose,
  onUpsert,
}: {
  readonly busy: boolean
  readonly failure: string | null
  readonly onClose: () => void
  readonly onUpsert: (entry: McpEntry) => Promise<void>
}) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const jsonId = useId()
  let entries: readonly McpEntry[] = []
  let parseError: string | null = null

  if (text.trim() !== '') {
    const parsed = parseMcpImport(text)
    if (parsed.ok) {
      entries = parsed.value
    } else {
      parseError = parsed.message
    }
  }

  const save = () => {
    setError(null)

    try {
      const items = entries.filter((entry) => selected.has(entry.name))

      void Promise.all(items.map((entry) => onUpsert(entry))).then(onClose, (cause: unknown) => {
        setError(cause instanceof Error ? cause.message : '配置无效。')
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '配置无效。')
    }
  }

  return (
    <div className="mcp-create__card">
      <div className="mcp-create__scope">
        <span className="mcp__muted">作用域</span>
        <ScopePill />
      </div>
      <label className="mcp-field" htmlFor={`${jsonId}-config`}>
        <span className="mcp__muted">完整配置</span>
        <Textarea
          autoComplete="off"
          className="mcp__code"
          disabled={busy}
          id={`${jsonId}-config`}
          onChange={(event) => {
            setText(event.target.value)
            setSelected(new Set())
            setError(null)
          }}
          placeholder={'{\n  "my-mcp-server": {\n    "type": "stdio",\n    "command": "",\n    "args": []\n  }\n}'}
          rows={12}
          spellCheck={false}
          value={text}
          variant="bare"
        />
      </label>
      <p className="mcp__muted">
        支持直接粘贴 {'{"server-name": {...}}'} 或 {'{"mcpServers": {"server-name": {...}}}'}。
      </p>
      {parseError === null ? null : (
        <p className="mcp__error" role="alert">
          {parseError}
        </p>
      )}
      {entries.length === 0 ? null : (
        <fieldset className="mcp__checks" disabled={busy}>
          <legend className="mcp__muted">
            选择要导入的服务器（{selected.size}/{entries.length}）
          </legend>
          <label className="mcp__check">
            <input
              checked={selected.size === entries.length}
              onChange={(event) => setSelected(new Set(event.target.checked ? entries.map((entry) => entry.name) : []))}
              type="checkbox"
            />
            全选
          </label>
          {entries.map((entry) => (
            <label className="mcp__check" key={entry.name}>
              <input
                checked={selected.has(entry.name)}
                onChange={(event) => {
                  const next = new Set(selected)

                  if (event.target.checked) {
                    next.add(entry.name)
                  } else {
                    next.delete(entry.name)
                  }

                  setSelected(next)
                }}
                type="checkbox"
              />
              {entry.name}
            </label>
          ))}
        </fieldset>
      )}
      {error === null && failure === null ? null : (
        <p className="mcp__error" role="alert">
          {error ?? failure}
        </p>
      )}
      <div className="mcp-create__footer">
        <Button
          disabled={busy || selected.size === 0 || parseError !== null}
          onClick={save}
          type="button"
          variant="soft"
        >
          {busy ? '保存中…' : '保存'}
        </Button>
        <button className="mcp__text-btn" disabled={busy} onClick={onClose} type="button">
          取消
        </button>
      </div>
    </div>
  )
}

/** 落在一格上的错误。字段位由 `mcpEntryFromForm` 给，界面只负责把它画到那一格旁边。 */
export interface McpFieldError {
  readonly field: McpField
  readonly message: string
}

function FieldError({ error, field }: { readonly error: McpFieldError | null; readonly field: McpField }) {
  if (error === null || error.field !== field) return null
  return (
    <span className="mcp-field__error" role="alert">
      {error.message}
    </span>
  )
}

export function McpFields({ entry, error }: { readonly entry: McpEntry; readonly error: McpFieldError | null }) {
  const { config, transport: declaredTransport } = entry
  const [transport, setTransport] = useState<McpTransport>(declaredTransport)
  const [envOpen, setEnvOpen] = useState(false)
  const envLabelId = useId()
  const fieldId = useId()
  const text = (key: string) =>
    typeof config[key] === 'string' || typeof config[key] === 'number' ? String(config[key]) : ''
  const json = (key: string, fallback: unknown) => JSON.stringify(config[key] ?? fallback, null, 2)
  const invalid = (field: McpField) => error !== null && error.field === field

  return (
    <div className="mcp-form">
      <div className="mcp-form__row">
        <label className="mcp-field mcp-field--narrow" htmlFor={`${fieldId}-name`}>
          <span className="mcp__muted">名称</span>
          <Input
            aria-invalid={invalid('name')}
            id={`${fieldId}-name`}
            name="name"
            placeholder="my-mcp-server"
            required
            variant="bare"
          />
          <FieldError error={error} field="name" />
        </label>
        <span className="mcp-form__scope">
          <span className="mcp__muted">作用域</span>
          <ScopePill />
        </span>
      </div>
      <div className="mcp-field mcp-field--narrow">
        <span className="mcp__muted">类型</span>
        <SegmentedControl
          label="类型"
          name="transport"
          onValueChange={setTransport}
          options={TRANSPORT_MODES}
          value={transport}
        />
        <FieldError error={error} field="transport" />
      </div>
      <label className="mcp-field mcp-field--narrow" htmlFor={`${fieldId}-timeout`}>
        <span className="mcp__muted">请求超时（毫秒，0 表示不限）</span>
        <Input
          aria-invalid={invalid('timeout')}
          defaultValue={text('timeout')}
          id={`${fieldId}-timeout`}
          max={2147483647}
          min={0}
          name="timeout"
          placeholder="30000"
          step={1}
          type="number"
          variant="bare"
        />
        <FieldError error={error} field="timeout" />
      </label>
      {transport === 'stdio' ? (
        <>
          <label className="mcp-field" htmlFor={`${fieldId}-command`}>
            <span className="mcp__muted">命令</span>
            <Input
              aria-invalid={invalid('command')}
              defaultValue={text('command')}
              id={`${fieldId}-command`}
              name="command"
              placeholder="npx"
              required
              variant="bare"
            />
            <FieldError error={error} field="command" />
          </label>
          <label className="mcp-field" htmlFor={`${fieldId}-args`}>
            <span className="mcp__muted">参数（JSON 字符串数组）</span>
            <Textarea
              aria-invalid={invalid('args')}
              defaultValue={json('args', [])}
              id={`${fieldId}-args`}
              name="args"
              placeholder='["-y", "@modelcontextprotocol/server-memory"]'
              rows={2}
              spellCheck={false}
              variant="bare"
            />
            <FieldError error={error} field="args" />
          </label>
          <label className="mcp-field" htmlFor={`${fieldId}-cwd`}>
            <span className="mcp__muted">工作目录（可选）</span>
            <Input
              aria-invalid={invalid('cwd')}
              defaultValue={text('cwd')}
              id={`${fieldId}-cwd`}
              name="cwd"
              placeholder="留空使用默认目录"
              variant="bare"
            />
            <FieldError error={error} field="cwd" />
          </label>
        </>
      ) : (
        <>
          <label className="mcp-field" htmlFor={`${fieldId}-url`}>
            <span className="mcp__muted">服务器 URL</span>
            <Input
              aria-invalid={invalid('url')}
              defaultValue={text('url')}
              id={`${fieldId}-url`}
              name="url"
              placeholder="https://example.com/mcp"
              required
              type="url"
              variant="bare"
            />
            <FieldError error={error} field="url" />
          </label>
          <label className="mcp-field" htmlFor={`${fieldId}-headers`}>
            <span className="mcp__muted">请求头（JSON，可选）</span>
            <Textarea
              aria-invalid={invalid('headers')}
              autoComplete="off"
              defaultValue={json('headers', {})}
              id={`${fieldId}-headers`}
              name="headers"
              rows={2}
              spellCheck={false}
              variant="bare"
            />
            <FieldError error={error} field="headers" />
          </label>
        </>
      )}
      <div className="mcp-field">
        <button
          aria-expanded={envOpen}
          className="mcp-form__collapsible"
          onClick={() => setEnvOpen((open) => !open)}
          type="button"
        >
          <span className={envOpen ? 'mcp-form__chevron mcp-form__chevron--open' : 'mcp-form__chevron'}>
            <ChevronDown aria-hidden="true" />
          </span>
          <span id={envLabelId}>环境变量（可选）</span>
        </button>
        {envOpen ? (
          <Textarea
            aria-invalid={invalid('env')}
            aria-labelledby={envLabelId}
            autoComplete="off"
            className="mcp__code"
            defaultValue={json('env', {})}
            name="env"
            placeholder={'{\n  "MY_API_KEY": "your-key"\n}'}
            rows={4}
            spellCheck={false}
            variant="bare"
          />
        ) : null}
        <FieldError error={error} field="env" />
      </div>
    </div>
  )
}
