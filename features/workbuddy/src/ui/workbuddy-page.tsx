import {
  AppDialog,
  Button,
  ConfirmDialog,
  copyFeedback,
  Hint,
  hairline,
  Icon,
  Pressable,
  ProgressBar,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  Spinner,
  ToggleRow,
} from '@poietica/design-system'
import { effect, openUrl, reduceMotion, signal, Text, token, View } from 'nsh'

export interface WorkBuddyAccountView {
  readonly id: string
  readonly label: string
  readonly kind: 'browser' | 'api_key'
  readonly plan: string | null
  readonly preferred: boolean
  readonly status: 'ok' | 'expired' | 'error'
  readonly statusMessage: string | null
  readonly usage: WorkBuddyUsageView | null
  readonly checkedInToday: boolean
  readonly checkin: WorkBuddyCheckinView | null
  readonly restUntil: number
  readonly restReason: string | null
}

export interface WorkBuddyUsageWindowView {
  readonly name: string
  readonly amount: number | null
  readonly limit: number | null
  readonly balance: number | null
  readonly display: string | null
  readonly runsOut: number | null
  readonly refused: boolean
  readonly aside: boolean
}

export interface WorkBuddyUsageView {
  readonly plan: string | null
  readonly windows: readonly WorkBuddyUsageWindowView[]
  readonly error: string | null
}

export interface WorkBuddyCheckinView {
  readonly day: string
  readonly outcome: 'done' | 'claimed' | 'failed' | 'skipped'
  readonly credit: number | null
  readonly streak: number | null
  readonly message: string | null
  readonly at: number
}

export interface WorkBuddyProxyView {
  readonly enabled: boolean
  readonly running: boolean
  readonly endpoint: string | null
  readonly providerState: 'disabled' | 'registered' | 'missing' | 'conflict' | 'error'
  readonly providerMessage: string | null
}

export interface WorkBuddySnapshotView {
  readonly accounts: readonly WorkBuddyAccountView[]
  readonly proxy: WorkBuddyProxyView
  readonly autoCheckin: boolean
}

export interface WorkBuddyLoginView {
  readonly loginId: string
  readonly url: string
  readonly instructions: string
  readonly state: 'waiting' | 'done' | 'failed'
  readonly message: string | null
}

export interface WorkBuddyCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

const PROVIDER_TEXT: Readonly<Record<WorkBuddyProxyView['providerState'], string>> = {
  disabled: '未启用',
  registered: '已注册为模型服务商',
  missing: '未注册',
  conflict: 'workbuddy 已被占用',
  error: '注册失败',
}

const CHECKIN_LABEL: Readonly<Record<WorkBuddyCheckinView['outcome'], string>> = {
  done: '已签到',
  claimed: '已签到',
  failed: '失败',
  skipped: '跳过',
}

export class WorkBuddySession {
  readonly snapshot = signal<WorkBuddySnapshotView | null>(null)
  readonly error = signal<string | null>(null)
  readonly busy = signal<string | null>(null)
  readonly login = signal<WorkBuddyLoginView | null>(null)
  readonly #core: WorkBuddyCore
  #closed = false

  constructor(core: WorkBuddyCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
  }

  async load(): Promise<void> {
    try {
      const next = await this.#core.request<WorkBuddySnapshotView>('workbuddy.snapshot')
      if (!this.#closed) {
        this.snapshot.set(next)
        this.error.set(null)
      }
    } catch (error) {
      if (!this.#closed) this.error.set(messageOf(error))
    }
  }

  async run(name: string, task: () => Promise<WorkBuddySnapshotView | void>): Promise<void> {
    this.busy.set(name)
    this.error.set(null)
    try {
      const next = await task()
      if (!this.#closed && next !== undefined) this.snapshot.set(next)
    } catch (error) {
      if (!this.#closed) this.error.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(null)
    }
  }

  async startLogin(accountId: string | null): Promise<void> {
    this.busy.set('login')
    this.error.set(null)
    try {
      const started = await this.#core.request<{
        loginId: string
        url: string
        instructions: string
      }>('workbuddy.startBrowserLogin', { accountId })
      if (!this.#closed) {
        this.login.set({
          loginId: started.loginId,
          url: started.url,
          instructions: started.instructions,
          state: 'waiting',
          message: null,
        })
      }
    } catch (error) {
      if (!this.#closed) this.error.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(null)
    }
  }

  async cancelLogin(): Promise<void> {
    const held = this.login()
    this.login.set(null)
    if (held !== null) {
      await this.#core.request('workbuddy.cancelLogin', { loginId: held.loginId }).catch(() => undefined)
    }
  }

  async refreshUsage(): Promise<void> {
    await this.run('usage', async () => {
      const next = await this.#core.request<WorkBuddySnapshotView>('workbuddy.refreshUsage', { accountId: null })
      return next
    })
  }

  async setPreferred(accountId: string): Promise<void> {
    await this.run(`preferred:${accountId}`, async () => {
      await this.#core.request('workbuddy.setPreferred', { accountId })
      await this.load()
    })
  }

  async checkin(accountId: string): Promise<void> {
    await this.run(`checkin:${accountId}`, async () => {
      await this.#core.request('workbuddy.checkin', { accountId })
      await this.load()
    })
  }

  async removeAccount(accountId: string): Promise<void> {
    await this.run('remove', async () => {
      await this.#core.request('workbuddy.removeAccount', { accountId })
      await this.load()
    })
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await this.run('enabled', async () => {
      await this.#core.request('workbuddy.setEnabled', { enabled })
      await this.load()
    })
  }

  async repair(): Promise<void> {
    await this.run('repair', async () => {
      await this.#core.request('workbuddy.repairProvider', {})
      await this.load()
    })
  }

  async setAutoCheckin(enabled: boolean): Promise<void> {
    await this.run('auto', async () => {
      await this.#core.request('workbuddy.setAutoCheckin', { enabled })
      await this.load()
    })
  }

  applyLoginEvent(event: { loginId: string; state: 'waiting' | 'done' | 'failed'; message: string | null }): void {
    const held = this.login()
    if (held === null || held.loginId !== event.loginId) return
    if (event.state === 'done') {
      this.login.set(null)
      void this.load()
      return
    }
    this.login.set({ ...held, state: event.state, message: event.message })
  }
}

export function WorkBuddyPage(props: { readonly session: WorkBuddySession }) {
  const session = props.session
  const removing = signal<WorkBuddyAccountView | null>(null)

  effect(() => {
    void session.load()
  })

  const snapshot = () => session.snapshot()
  const accounts = () => snapshot()?.accounts ?? []
  const proxy = () => snapshot()?.proxy ?? null
  const busy = () => session.busy()

  return (
    <SettingsContent testID="settings-workbuddy" title="反向代理">
      <SettingsPage>
        {snapshot() === null ? (
          session.error() === null ? (
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
              正在读取 WorkBuddy 账号…
            </Text>
          ) : (
            <ErrorBar text={`读不到 WorkBuddy 的状态：${session.error() ?? ''}`} />
          )
        ) : null}

        {snapshot() !== null && session.error() !== null ? <ErrorBar text={session.error() ?? ''} /> : null}

        <AccountsGroup
          accounts={accounts}
          busy={busy}
          onRefresh={() => void session.refreshUsage()}
          onPreferred={(id) => void session.setPreferred(id)}
          onRelogin={(id) => void session.startLogin(id)}
          onCheckin={(id) => void session.checkin(id)}
          onRemove={(account) => removing.set(account)}
          onAdd={() => void session.startLogin(null)}
        />

        {proxy() === null ? null : (
          <ProxyGroup
            proxy={
              proxy() ?? {
                enabled: false,
                running: false,
                endpoint: null,
                providerState: 'disabled',
                providerMessage: null,
              }
            }
            autoCheckin={snapshot()?.autoCheckin === true}
            busy={busy()}
            hasAccounts={accounts().length > 0}
            onEnabled={(enabled) => void session.setEnabled(enabled)}
            onRepair={() => void session.repair()}
            onAutoCheckin={(enabled) => void session.setAutoCheckin(enabled)}
          />
        )}
      </SettingsPage>

      {session.login() === null ? null : (
        <LoginDialog
          login={session.login() ?? { loginId: '', url: '', instructions: '', state: 'waiting', message: null }}
          onCancel={() => void session.cancelLogin()}
        />
      )}

      <ConfirmDialog
        testID="workbuddy-remove-dialog"
        open={removing() !== null}
        title={`移除 ${removing()?.label ?? ''}？`}
        description={`移除后，这个账号的令牌和积分缓存会从本机删除。${
          removing()?.preferred === true ? '它是当前首选账号，移除后会自动换下一个。' : ''
        }`}
        confirmLabel="移除"
        destructive
        onClose={() => removing.set(null)}
        onConfirm={() => {
          const target = removing()
          removing.set(null)
          if (target !== null) void session.removeAccount(target.id)
        }}
      />
    </SettingsContent>
  )
}

function AccountsGroup(props: {
  readonly accounts: () => readonly WorkBuddyAccountView[]
  readonly busy: () => string | null
  readonly onRefresh: () => void
  readonly onPreferred: (id: string) => void
  readonly onRelogin: (id: string) => void
  readonly onCheckin: (id: string) => void
  readonly onRemove: (account: WorkBuddyAccountView) => void
  readonly onAdd: () => void
}) {
  return (
    <SettingsGroup
      title="账号"
      headerAction={
        <Button variant="soft" size="xs" disabled={props.busy() !== null} onPress={props.onRefresh}>
          <Text>{props.busy() === 'usage' ? '刷新中…' : '刷新积分'}</Text>
        </Button>
      }
    >
      {props.accounts().length === 0 ? (
        <Text
          style={{
            paddingVertical: 16,
            paddingHorizontal: 14,
            fontSize: 12,
            lineHeight: 18,
            color: token('muted-foreground'),
          }}
        >
          还没有 WorkBuddy 账号。登录后，这里会显示套餐、积分和每日签到。
        </Text>
      ) : (
        <Each of={props.accounts()} key={(account) => account.id}>
          {(account) => (
            <AccountCard
              account={account()}
              busy={props.busy()}
              onPreferred={() => props.onPreferred(account().id)}
              onRelogin={() => props.onRelogin(account().id)}
              onCheckin={() => props.onCheckin(account().id)}
              onRemove={() => props.onRemove(account())}
            />
          )}
        </Each>
      )}
      <Pressable
        testID="workbuddy-add"
        accessibilityLabel="添加 WorkBuddy 账号"
        onPress={props.busy() === null ? props.onAdd : undefined}
        hoverStyle={{ backgroundColor: token('control-hover') }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: 11,
          paddingHorizontal: 14,
          borderTopWidth: hairline(),
          borderTopColor: token('settings-divider'),
          borderStyle: 'dashed',
        }}
      >
        <Icon name="Plus" color={token('muted-foreground')} size={14} />
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>添加 WorkBuddy 账号</Text>
      </Pressable>
    </SettingsGroup>
  )
}

function AccountCard(props: {
  readonly account: WorkBuddyAccountView
  readonly busy: string | null
  readonly onPreferred: () => void
  readonly onRelogin: () => void
  readonly onCheckin: () => void
  readonly onRemove: () => void
}) {
  const checkinBusy = (): boolean => props.busy === `checkin:${props.account.id}`
  const checkinText = (): string | null => checkinTextOf(props.account)
  return (
    <View
      testID={`workbuddy-account-${props.account.id}`}
      style={{
        borderTopWidth: hairline(),
        borderTopColor: token('settings-divider'),
        paddingVertical: 12,
        paddingHorizontal: 14,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <AccountIdentity account={props.account} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <IconAction
            testID={`workbuddy-preferred-${props.account.id}`}
            label={props.account.preferred ? '首选' : '设为首选'}
            icon="Star"
            active={props.account.preferred}
            disabled={props.account.preferred || props.busy !== null}
            onPress={props.onPreferred}
          />
          <IconAction label="重新登录" icon="LogIn" disabled={props.busy !== null} onPress={props.onRelogin} />
          {props.account.kind === 'browser' ? (
            <IconAction
              label={checkinBusy() ? '签到中…' : props.account.checkedInToday ? '今日已签到' : '签到'}
              icon="CalendarCheck"
              spinning={checkinBusy()}
              disabled={checkinBusy() || props.busy !== null || props.account.checkedInToday}
              onPress={props.onCheckin}
            />
          ) : null}
          <IconAction
            label="移除"
            icon="Trash2"
            tone="danger"
            disabled={props.busy !== null}
            onPress={props.onRemove}
          />
        </View>
      </View>

      <Credits account={props.account} />
      {checkinText() === null ? null : (
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>{checkinText() ?? ''}</Text>
      )}
      {props.account.statusMessage !== null && props.account.status !== 'expired' ? (
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('destructive') }}>
          {props.account.statusMessage}
        </Text>
      ) : null}
      {props.account.restReason === null ? null : (
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>
          {props.account.restReason}
        </Text>
      )}
    </View>
  )
}

function AccountIdentity(props: { readonly account: WorkBuddyAccountView }) {
  const rest = (): string | null => restLabel(props.account)
  return (
    <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      <Text style={{ fontSize: 13, lineHeight: 17.5, fontWeight: '550', color: token('foreground') }}>
        {props.account.label}
      </Text>
      <Badge
        text={
          props.account.plan ??
          props.account.usage?.plan ??
          (props.account.kind === 'api_key' ? 'API Key' : '未读取套餐')
        }
      />
      {props.account.status === 'expired' ? <Badge text="需要重新登录" tone="warning" /> : null}
      {props.account.status === 'error' ? <Badge text="读取失败" tone="danger" /> : null}
      {rest() === null ? null : <Badge text={rest() ?? ''} tone="warning" />}
    </View>
  )
}

function Credits(props: { readonly account: WorkBuddyAccountView }) {
  const usage = () => props.account.usage
  const emptyText = (): string | null => {
    const current = usage()
    if (current === null) return '积分尚未读取，点右上角刷新。'
    if (current.windows.length > 0) return null
    return props.account.kind === 'api_key'
      ? 'API Key 账号不提供积分读数。'
      : (current.error ?? '上游没有返回积分窗口。')
  }
  const primary = (): WorkBuddyUsageWindowView | undefined => {
    const current = usage()
    if (current === null) return undefined
    return current.windows.find((window) => !window.aside) ?? current.windows[0]
  }
  const percent = (): number | null => {
    const current = primary()
    return current === undefined ? null : windowPercent(current)
  }
  return (
    <View>
      {emptyText() !== null ? (
        <Muted text={emptyText() ?? ''} />
      ) : (
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
              {usageLine(primary() as WorkBuddyUsageWindowView)}
            </Text>
            {primary()?.runsOut == null ? null : (
              <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>
                {`${formatCredit(primary()?.runsOut ?? 0)} 积分即将到期`}
              </Text>
            )}
            {primary()?.refused === true ? <Badge text="已用尽" tone="warning" /> : null}
          </View>
          {percent() === null ? null : (
            <ProgressBar
              value={percent() ?? 0}
              label={`${primary()?.name ?? ''} 剩余 ${String(Math.round(percent() ?? 0))}%`}
              trackStyle={{ height: 4, borderRadius: 999, overflow: 'hidden', backgroundColor: token('card-divider') }}
              indicatorStyle={{ height: 4, backgroundColor: token('primary') }}
            />
          )}
        </View>
      )}
    </View>
  )
}

function ProxyGroup(props: {
  readonly proxy: WorkBuddyProxyView
  readonly autoCheckin: boolean
  readonly busy: string | null
  readonly hasAccounts: boolean
  readonly onEnabled: (enabled: boolean) => void
  readonly onRepair: () => void
  readonly onAutoCheckin: (enabled: boolean) => void
}) {
  const conflict = (): boolean => props.proxy.providerState === 'conflict'
  return (
    <SettingsGroup title="反代">
      <ToggleRow
        label="启用内置反代"
        description="只监听本机，只把 OpenAI 兼容的对话请求转发到 WorkBuddy；不代理其它站点。"
        checked={props.proxy.enabled}
        onChange={props.onEnabled}
      />
      <SettingsRow label="本地端点" description="omp 用这条地址访问本地反代。" divided>
        <Text
          style={{
            fontFamily: token('font-mono'),
            fontSize: 12,
            lineHeight: 16,
            numberOfLines: 1,
            color: token('muted-foreground'),
          }}
        >
          {props.proxy.endpoint ?? '未启动'}
        </Text>
      </SettingsRow>
      <SettingsRow
        label="模型服务商"
        description={
          conflict()
            ? '注册后会在「模型」里出现 WorkBuddy 服务商。'
            : (props.proxy.providerMessage ?? '注册后会在「模型」里出现 WorkBuddy 服务商。')
        }
        warning={conflict() ? (props.proxy.providerMessage ?? undefined) : undefined}
        divided
      >
        <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
          {PROVIDER_TEXT[props.proxy.providerState]}
        </Text>
        {props.hasAccounts && props.proxy.enabled && props.proxy.providerState !== 'registered' ? (
          <Button variant="ghost" size="xs" disabled={props.busy !== null} onPress={props.onRepair}>
            <Text>重新注册</Text>
          </Button>
        ) : null}
      </SettingsRow>
      <ToggleRow
        label="每日自动签到"
        description="应用运行时，每天第一次打开就替所有已登录账号领一次；失败会在账号下写明。"
        checked={props.autoCheckin}
        divided
        onChange={props.onAutoCheckin}
      />
    </SettingsGroup>
  )
}

function LoginDialog(props: { readonly login: WorkBuddyLoginView; readonly onCancel: () => void }) {
  const { copied, copy } = copyFeedback(2200)
  return (
    <AppDialog
      open
      testID="workbuddy-login"
      title="WorkBuddy 登录"
      showCloseButton={false}
      closeOnBackdropPress={false}
      onOpenChange={(event) => {
        if (!event.open) props.onCancel()
      }}
      backdropStyle={{ backgroundColor: token('scrim-strong') }}
      style={{
        width: 520,
        maxWidth: 520,
        gap: 12,
        padding: 18,
        borderRadius: 14,
        borderWidth: hairline(),
        borderColor: token('settings-frame'),
        backgroundColor: token('popover'),
      }}
    >
      <View style={{ gap: 12 }}>
        <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: token('foreground') }}>
          WorkBuddy 登录
        </Text>
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
          {props.login.instructions}
        </Text>
        <View
          style={{
            paddingVertical: 8,
            paddingHorizontal: 10,
            borderRadius: 8,
            backgroundColor: token('input-surface'),
            borderWidth: 1,
            borderColor: token('input-border'),
          }}
        >
          <Text style={{ fontFamily: token('font-mono'), fontSize: 11, lineHeight: 15, color: token('foreground') }}>
            {props.login.url}
          </Text>
        </View>
        {props.login.state === 'waiting' ? (
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>等待浏览器完成授权…</Text>
        ) : null}
        {props.login.state === 'failed' ? (
          <Text role="alert" style={{ fontSize: 12, lineHeight: 16, color: token('destructive') }}>
            {props.login.message ?? '登录失败'}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
          <Button
            variant="soft"
            size="sm"
            onPress={() => {
              void openUrl(props.login.url).catch(() => undefined)
            }}
          >
            <Icon name="ExternalLink" color={token('foreground')} size={13} />
            <Text>在浏览器中打开</Text>
          </Button>
          <Button variant="outline" size="sm" onPress={() => copy(props.login.url)}>
            <Icon name={copied() ? 'Check' : 'Copy'} color={token('foreground')} size={13} />
            <Text>{copied() ? '已复制' : '复制链接'}</Text>
          </Button>
          <Button variant="ghost" size="sm" onPress={props.onCancel}>
            <Text>取消</Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  )
}

function Badge(props: { readonly text: string; readonly tone?: 'warning' | 'danger' }) {
  const fg =
    props.tone === 'danger'
      ? token('destructive')
      : props.tone === 'warning'
        ? token('warning')
        : token('muted-foreground')
  return (
    <View style={{ paddingVertical: 1, paddingHorizontal: 6, borderRadius: 999, backgroundColor: token('divider') }}>
      <Text style={{ fontSize: 10, lineHeight: 14, fontWeight: '500', color: fg }}>{props.text}</Text>
    </View>
  )
}

function IconAction(props: {
  readonly label: string
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly disabled?: boolean
  readonly active?: boolean
  readonly spinning?: boolean
  readonly tone?: 'danger'
  readonly testID?: string
  readonly onPress: () => void
}) {
  const hovered = signal(false)
  const focused = signal(false)
  const disabled = (): boolean => props.disabled === true
  const active = (): boolean => props.active === true
  const hot = (): boolean => hovered() || focused()
  const ink = (): string => {
    if (active()) return token('warning')
    if (hot() && !disabled()) return props.tone === 'danger' ? token('destructive') : token('foreground')
    return token('muted-foreground')
  }
  const background = (): string => {
    if (!hot() || disabled()) return 'transparent'
    return props.tone === 'danger' ? token('destructive-soft') : token('accent')
  }
  return (
    <Pressable
      testID={props.testID}
      focusable
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: disabled(), selected: active() }}
      tooltip={<Hint text={props.label} delay={150} />}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onFocusIn={() => focused.set(true)}
      onFocusOut={() => focused.set(false)}
      onPress={disabled() ? undefined : props.onPress}
      style={{
        width: 26,
        height: 26,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: background(),
        opacity: active() ? 1 : disabled() ? 0.5 : 1,
        transitionProperty: 'background-color, color',
        transitionDuration: reduceMotion() ? 0 : '140ms',
      }}
    >
      {props.spinning === true ? (
        <Spinner size={14} color={ink()} />
      ) : (
        <Icon name={props.icon} color={ink()} size={14} />
      )}
    </Pressable>
  )
}

function Muted(props: { readonly text: string }) {
  return <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('muted-foreground') }}>{props.text}</Text>
}

function ErrorBar(props: { readonly text: string }) {
  return (
    <View
      role="alert"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: hairline(),
        borderColor: token('destructive'),
        borderRadius: 10,
      }}
    >
      <Icon name="CircleAlert" color={token('destructive')} size={14} />
      <Text style={{ flex: 1, fontSize: 12, lineHeight: 17.4, color: token('foreground') }}>{props.text}</Text>
    </View>
  )
}

function windowPercent(window: WorkBuddyUsageWindowView): number | null {
  if (window.amount !== null && window.limit !== null && window.limit > 0) {
    return Math.min(100, Math.max(0, (100 * (window.limit - window.amount)) / window.limit))
  }
  return null
}

function remainingOf(window: WorkBuddyUsageWindowView): number | null {
  if (window.amount !== null && window.limit !== null) return Math.max(0, window.limit - window.amount)
  return window.balance
}

function usageLine(window: WorkBuddyUsageWindowView): string {
  const remaining = remainingOf(window)
  const value =
    remaining === null
      ? window.display
      : [formatCredit(remaining), window.limit === null ? null : formatCredit(window.limit)]
          .filter((part) => part !== null)
          .join(' / ')
  return [window.name, value].filter((part) => part !== null).join(' · ')
}

function formatCredit(value: number): string {
  return String(Math.round(value * 100) / 100)
}

function restLabel(account: WorkBuddyAccountView): string | null {
  const left = account.restUntil - Date.now()
  if (left <= 0) return null
  const minutes = Math.max(1, Math.ceil(left / 60_000))
  const tail =
    minutes >= 60 ? `${String(Math.floor(minutes / 60))} 小时 ${String(minutes % 60)} 分` : `${String(minutes)} 分钟`
  return `冷却中 · ${tail}后重试`
}

function todayKey(): string {
  const date = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function checkinTextOf(account: WorkBuddyAccountView): string | null {
  const checkin = account.checkin
  if (checkin === null) return null
  if (account.checkedInToday) {
    const credit = checkin.credit === null ? '' : ` +${String(checkin.credit)}`
    const streak = checkin.streak === null ? '' : ` · 连续 ${String(checkin.streak)} 天`
    return `今日已签到${credit}${streak}`
  }
  if (checkin.day === todayKey()) {
    return `今日签到：${CHECKIN_LABEL[checkin.outcome]}${checkin.message === null ? '' : ` · ${checkin.message}`}`
  }
  return `上次签到 ${dayLabel(checkin.at)}`
}

function dayLabel(at: number): string {
  const date = new Date(at)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${month}/${day}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
