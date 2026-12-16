import { AppDialog, Button, color, hairline, Icon, Segmented, TextField } from '@poietica/design-system/nsh'
import { Clipboard, effect, openUrl, signal, Text, View } from 'nsh'
import type { ModelsSession } from './models-session'
import type { LoginEventView, LoginProviderView } from './models-view'

/*
 * 服务商认证与账号登录（照 features/models/src/ui/provider-auth.tsx / account-login.tsx / secret-input.tsx）：
 * 一家服务商的面板里放「账号登录 | API Key」；账号登录流程全在 Core 的 omp 里跑，这边只交回网址、进度、
 * 要填的一格与结局。登录对话框整页挂一个。
 */

type Method = 'account' | 'api_key'

const METHODS: readonly { readonly value: Method; readonly label: string }[] = [
  { value: 'account', label: '账号登录' },
  { value: 'api_key', label: 'API Key' },
]

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message !== '' ? error.message : fallback
}

/** omp 的登录名单按「凭据记在哪一家」归并：一家有几条流程时取与它同名的那条。 */
export function loginDirectoryOf(entries: readonly LoginProviderView[]): ReadonlyMap<string, LoginProviderView> {
  const byProvider = new Map<string, LoginProviderView>()
  for (const entry of entries) {
    if (!entry.available) continue
    const held = byProvider.get(entry.provider)
    if (held === undefined || (held.id !== entry.provider && entry.id === entry.provider)) {
      byProvider.set(entry.provider, entry)
    }
  }
  return byProvider
}

export function signedInOf(entries: readonly LoginProviderView[], providerId: string): boolean {
  return loginDirectoryOf(entries).get(providerId)?.authenticated === true
}

export function canSignInOf(entries: readonly LoginProviderView[], providerId: string): boolean {
  const entry = loginDirectoryOf(entries).get(providerId)
  return entry !== undefined && !entry.issuesApiKey
}

type PromptEvent = Extract<LoginEventView, { kind: 'prompt' }>

interface LoginFlow {
  readonly loginId: string | null
  readonly entry: LoginProviderView
  readonly auth: {
    readonly url: string
    readonly code: string | null
    readonly instructions: string | null
  } | null
  readonly progress: string | null
  readonly prompt: PromptEvent | null
  readonly fallback: PromptEvent | null
  readonly outcome:
    | { readonly ok: true; readonly account: string | null; readonly key: boolean }
    | { readonly ok: false; readonly message: string }
    | null
}

function reduce(flow: LoginFlow, event: LoginEventView): LoginFlow {
  switch (event.kind) {
    case 'auth':
      return {
        ...flow,
        auth: { url: event.launchUrl ?? event.url, code: event.code, instructions: event.instructions },
      }
    case 'progress':
      return { ...flow, progress: event.message }
    case 'prompt':
      return event.fallback ? { ...flow, fallback: event } : { ...flow, prompt: event }
    case 'done':
      return {
        ...flow,
        prompt: null,
        fallback: null,
        outcome: {
          ok: true,
          account: event.identity?.email ?? event.identity?.orgName ?? null,
          key: event.identity?.kind === 'api_key',
        },
      }
    case 'failed':
      return { ...flow, prompt: null, fallback: null, outcome: { ok: false, message: event.message } }
  }
}

export class ModelsLoginController {
  readonly flow = signal<LoginFlow | null>(null)
  readonly #session: ModelsSession
  readonly #early = new Map<string, LoginEventView[]>()
  readonly #unsubscribe: () => void
  #claimed: string | null = null
  #onDone: (() => void | Promise<void>) | undefined
  #closed = false

  constructor(session: ModelsSession) {
    this.#session = session
    this.#unsubscribe = session.onLoginEvent(({ loginId, event }) => this.#onEvent(loginId, event))
  }

  dispose(): void {
    this.#closed = true
    this.#unsubscribe()
  }

  start(entry: LoginProviderView, onDone?: () => void | Promise<void>): void {
    if (this.#closed) return
    this.#onDone = onDone
    this.#claimed = null
    this.flow.set({
      loginId: null,
      entry,
      auth: null,
      progress: null,
      prompt: null,
      fallback: null,
      outcome: null,
    })
    void this.#session.startLogin(entry.id).then(
      (loginId) => {
        if (this.#closed) return
        this.#claimed = loginId
        const held = this.#early.get(loginId) ?? []
        this.#early.delete(loginId)
        this.flow.update((current) => {
          if (current === null || current.entry.id !== entry.id) return current
          return held.reduce(reduce, { ...current, loginId })
        })
      },
      (error: unknown) => {
        if (this.#closed) return
        this.flow.update((current) =>
          current === null ? current : { ...current, outcome: { ok: false, message: messageOf(error, String(error)) } },
        )
      },
    )
  }

  answer(prompt: PromptEvent, value: string): void {
    const loginId = this.flow()?.loginId
    if (loginId === null || loginId === undefined) return
    this.flow.update((live) => {
      if (live === null) return live
      return prompt.fallback ? { ...live, fallback: null, progress: '正在完成登录…' } : { ...live, prompt: null }
    })
    void this.#session.answerLogin(loginId, prompt.promptId, value).catch((error: unknown) => {
      this.flow.update((live) =>
        live === null ? live : { ...live, outcome: { ok: false, message: messageOf(error, String(error)) } },
      )
    })
  }

  close(): void {
    const live = this.flow()
    if (live?.loginId != null && live.outcome === null) {
      void this.#session.cancelLogin(live.loginId).catch(() => undefined)
    }
    this.flow.set(null)
  }

  retry(): void {
    const live = this.flow()
    if (live !== null) this.start(live.entry, this.#onDone)
  }

  #onEvent(loginId: string, event: LoginEventView): void {
    if (event.kind === 'auth') void openUrl(event.launchUrl ?? event.url).catch(() => undefined)
    if (event.kind === 'done')
      void Promise.resolve()
        .then(() => this.#onDone?.())
        .catch(() => undefined)
    if (this.#claimed === loginId) {
      this.flow.update((current) =>
        current === null || current.loginId !== loginId ? current : reduce(current, event),
      )
      return
    }
    this.#early.set(loginId, [...(this.#early.get(loginId) ?? []), event])
  }
}

export interface ProviderAuthProps {
  readonly session: ModelsSession
  readonly login: ModelsLoginController
  readonly providerId: string
  readonly configured: () => boolean
  readonly disabled?: () => boolean
  readonly submitLabel?: string
  readonly onAuthorized?: () => void | Promise<void>
}

export function ProviderAuth(props: ProviderAuthProps) {
  const picked = signal<Method | null>(null)
  const entry = () => loginDirectoryOf(props.session.logins()).get(props.providerId)
  const accountCapable = () => {
    const held = entry()
    return held !== undefined && !held.issuesApiKey
  }
  const signedIn = () => entry()?.authenticated === true
  const fallback = (): Method => (signedIn() ? 'account' : props.configured() && !signedIn() ? 'api_key' : 'account')
  const method = (): Method => {
    if (!accountCapable()) return 'api_key'
    return picked() ?? fallback()
  }
  const disabled = () => props.disabled?.() === true

  return (
    <View style={{ gap: 12 }}>
      <If when={accountCapable()}>
        {() => (
          <Segmented
            testID={`models-auth-mode-${props.providerId}`}
            accessibilityLabel="认证方式"
            tone="raised"
            value={method()}
            options={METHODS}
            onChange={(value) => picked.set(value)}
          />
        )}
      </If>
      <If when={method() === 'account' && entry() !== undefined}>
        {() => (
          <AccountSection
            session={props.session}
            login={props.login}
            entry={entry}
            disabled={disabled}
            onSignIn={() => {
              const held = entry()
              if (held !== undefined) props.login.start(held, () => props.onAuthorized?.())
            }}
          />
        )}
      </If>
      <If when={!(method() === 'account' && entry() !== undefined)}>
        {() => (
          <ApiKeySection
            session={props.session}
            providerId={props.providerId}
            keySaved={() => props.configured() && !signedIn()}
            disabled={disabled}
            submitLabel={props.submitLabel ?? '保存'}
            onAuthorized={props.onAuthorized}
            login={props.login}
            loginEntry={entry}
          />
        )}
      </If>
    </View>
  )
}

function AccountSection(props: {
  readonly session: ModelsSession
  readonly login: ModelsLoginController
  readonly entry: () => LoginProviderView | undefined
  readonly disabled: () => boolean
  readonly onSignIn: () => void
}) {
  const busy = signal(false)
  const error = signal<string | null>(null)
  const logout = async () => {
    const held = props.entry()
    if (held === undefined) return
    busy.set(true)
    error.set(null)
    try {
      await props.session.logout(held.provider)
    } catch (cause) {
      error.set(messageOf(cause, '退出登录失败，请重试。'))
    } finally {
      busy.set(false)
    }
  }
  const authenticated = () => props.entry()?.authenticated === true
  return (
    <View style={{ gap: 12 }}>
      <If when={!authenticated()}>
        {() => (
          <View
            style={{
              minHeight: 36,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
            }}
          >
            <View style={{ minWidth: 0, flexShrink: 1, gap: 2 }}>
              <Text style={{ fontSize: 13, lineHeight: 17.55, fontWeight: '550', color: color('foreground') }}>
                {props.entry()?.name ?? ''}
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
                使用订阅账号登录，无需 API Key。
              </Text>
            </View>
            <Button disabled={props.disabled()} size="xs" onPress={props.onSignIn}>
              <Text>登录</Text>
            </Button>
          </View>
        )}
      </If>
      <If when={authenticated()}>
        {() => (
          <View
            style={{
              minHeight: 36,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
            }}
          >
            <View style={{ minWidth: 0, flexShrink: 1, gap: 2 }}>
              <Text style={{ fontSize: 13, lineHeight: 17.55, fontWeight: '550', color: color('foreground') }}>
                已登录
              </Text>
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 17.4,
                  numberOfLines: 1,
                  color: color('muted-foreground'),
                }}
              >
                {props.entry()?.account ?? props.entry()?.name ?? ''}
              </Text>
            </View>
            <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Button disabled={props.disabled() || busy()} size="xs" variant="ghost" onPress={() => void logout()}>
                <Text>退出登录</Text>
              </Button>
              <Button disabled={props.disabled() || busy()} size="xs" variant="soft" onPress={props.onSignIn}>
                <Text>切换账号</Text>
              </Button>
            </View>
          </View>
        )}
      </If>
      {error() === null ? null : (
        <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('destructive') }}>{error()}</Text>
      )}
    </View>
  )
}

function ApiKeySection(props: {
  readonly session: ModelsSession
  readonly providerId: string
  readonly keySaved: () => boolean
  readonly disabled: () => boolean
  readonly submitLabel: string
  readonly onAuthorized: (() => void | Promise<void>) | undefined
  readonly login: ModelsLoginController
  readonly loginEntry: () => LoginProviderView | undefined
}) {
  const value = signal('')
  const busy = signal(false)
  const error = signal<string | null>(null)
  const locked = () => props.disabled() || busy()
  const save = async (): Promise<void> => {
    const key = value().trim()
    if (key === '' || locked()) return
    busy.set(true)
    error.set(null)
    try {
      await props.session.setApiKey(props.providerId, key)
      value.set('')
      await props.onAuthorized?.()
    } catch (cause) {
      error.set(messageOf(cause, '保存失败，请重试。'))
    } finally {
      busy.set(false)
    }
  }
  const remove = async (): Promise<void> => {
    if (locked()) return
    busy.set(true)
    error.set(null)
    try {
      await props.session.clearApiKey(props.providerId)
    } catch (cause) {
      error.set(messageOf(cause, '移除失败，请重试。'))
    } finally {
      busy.set(false)
    }
  }
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <SecretInput
            value={value()}
            disabled={locked()}
            placeholder={props.keySaved() ? '已保存，输入新的 Key 以替换' : '粘贴 API Key'}
            accessibilityLabel="API Key"
            onChange={(next) => value.set(next)}
            onSubmit={() => void save()}
          />
        </View>
        <Button disabled={locked() || value().trim() === ''} size="xs" onPress={() => void save()}>
          <Text>{props.submitLabel}</Text>
        </Button>
        {props.keySaved() ? (
          <Button disabled={locked()} size="xs" variant="ghost" onPress={() => void remove()}>
            <Text>移除</Text>
          </Button>
        ) : null}
      </View>
      <If when={props.loginEntry()?.issuesApiKey === true}>
        {() => (
          <Text
            role="button"
            onPress={() => {
              const held = props.loginEntry()
              if (held !== undefined) props.login.start(held, () => props.onAuthorized?.())
            }}
            style={{
              alignSelf: 'flex-start',
              fontSize: 12,
              lineHeight: 17.4,
              color: color('muted-foreground'),
            }}
          >
            没有 Key？在浏览器中登录获取
          </Text>
        )}
      </If>
      {error() === null ? null : (
        <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('destructive') }}>{error()}</Text>
      )}
    </View>
  )
}

export function SecretInput(props: {
  readonly value: string
  readonly disabled?: boolean
  readonly placeholder?: string
  readonly accessibilityLabel?: string
  readonly onChange?: (value: string) => void
  readonly onSubmit?: () => void
}) {
  const revealed = signal(false)
  const toggle = () => {
    if (props.disabled === true) return
    revealed.set(!revealed())
  }
  return (
    <View style={{ position: 'relative' }}>
      <TextField
        value={props.value}
        masked={!revealed()}
        disabled={props.disabled}
        placeholder={props.placeholder}
        accessibilityLabel={props.accessibilityLabel}
        onChange={(value) => props.onChange?.(value)}
        onSubmit={() => props.onSubmit?.()}
        style={{ paddingRight: 36 }}
      />
      <View
        role="button"
        accessibilityLabel={revealed() ? '隐藏 API Key' : '显示 API Key'}
        accessibilityState={{ disabled: props.disabled === true }}
        onPress={props.disabled === true ? undefined : toggle}
        hoverStyle={props.disabled === true ? undefined : { backgroundColor: color('control-hover') }}
        style={{
          position: 'absolute',
          top: 2,
          bottom: 2,
          right: 2,
          width: 30,
          borderRadius: 7,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: props.disabled === true ? 0.45 : 1,
        }}
      >
        <Icon name={revealed() ? 'EyeOff' : 'Eye'} color={color('muted-foreground')} size={16} />
      </View>
    </View>
  )
}

export function ModelsLoginDialog(props: { readonly login: ModelsLoginController }) {
  const flow = () => props.login.flow()
  const headerTitle = () => (flow() === null ? '登录' : `登录 ${flow()?.entry.name ?? ''}`)
  return (
    <AppDialog
      open={flow() !== null}
      title={headerTitle()}
      headerTitle={headerTitle}
      closeOnBackdropPress={false}
      style={{ maxWidth: 416 }}
      onOpenChange={(event) => {
        if (!event.open) props.login.close()
      }}
      footer={<LoginFooter login={props.login} />}
    >
      <If when={flow() !== null}>{() => <LoginBody controller={props.login} />}</If>
    </AppDialog>
  )
}

function LoginFooter(props: { readonly login: ModelsLoginController }) {
  const outcome = () => props.login.flow()?.outcome ?? null
  return (
    <>
      <If when={outcome() === null}>
        {() => (
          <Button size="sm" variant="ghost" onPress={() => props.login.close()}>
            <Text>取消</Text>
          </Button>
        )}
      </If>
      <If when={outcome() !== null && outcome()?.ok === true}>
        {() => (
          <Button size="sm" onPress={() => props.login.close()}>
            <Text>完成</Text>
          </Button>
        )}
      </If>
      <If when={outcome() !== null && outcome()?.ok === false}>
        {() => (
          <>
            <Button size="sm" variant="ghost" onPress={() => props.login.close()}>
              <Text>关闭</Text>
            </Button>
            <Button size="sm" onPress={() => props.login.retry()}>
              <Text>重试</Text>
            </Button>
          </>
        )}
      </If>
    </>
  )
}

function LoginBody(props: { readonly controller: ModelsLoginController }) {
  const flow = () => props.controller.flow()
  return (
    <View style={{ gap: 12 }}>
      <If when={flow()?.outcome != null}>{() => <LoginOutcome flow={flow} />}</If>
      <If when={flow()?.outcome == null && flow()?.prompt != null}>
        {() => {
          const prompt = () => flow()?.prompt ?? null
          return (
            <If when={prompt() !== null}>
              {() => (
                <PromptForm
                  prompt={() => prompt() as PromptEvent}
                  onSubmit={(value) => {
                    const current = prompt()
                    if (current !== null) props.controller.answer(current, value)
                  }}
                />
              )}
            </If>
          )
        }}
      </If>
      <If when={flow()?.outcome == null && flow()?.prompt == null && flow()?.auth == null}>
        {() => <Waiting text={flow()?.progress ?? '正在打开授权页…'} />}
      </If>
      <If
        when={flow()?.outcome == null && flow()?.prompt == null && flow()?.auth != null && flow()?.auth?.code != null}
      >
        {() => <DeviceCodeBody flow={flow} controller={props.controller} />}
      </If>
      <If
        when={flow()?.outcome == null && flow()?.prompt == null && flow()?.auth != null && flow()?.auth?.code == null}
      >
        {() => <BrowserBody flow={flow} controller={props.controller} />}
      </If>
    </View>
  )
}

function LoginOutcome(props: { readonly flow: () => LoginFlow | null }) {
  const outcome = () => props.flow()?.outcome ?? null
  return (
    <If when={outcome() !== null}>
      {() => {
        const current = outcome()
        if (current === null) return null
        if (!current.ok) {
          return (
            <View style={{ gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="CircleAlert" color={color('destructive')} size={16} />
                <Text style={{ fontSize: 13, lineHeight: 19.5, fontWeight: '550', color: color('foreground') }}>
                  登录失败
                </Text>
              </View>
              <View
                style={{
                  maxHeight: 120,
                  paddingVertical: 8,
                  paddingHorizontal: 10,
                  borderRadius: 8,
                  backgroundColor: color('muted'),
                }}
              >
                <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>
                  {current.message}
                </Text>
              </View>
            </View>
          )
        }
        return (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="CircleCheck" color={color('success')} size={16} />
              <Text style={{ fontSize: 13, lineHeight: 19.5, fontWeight: '550', color: color('foreground') }}>
                {current.key ? '已获取 API Key' : '登录成功'}
              </Text>
            </View>
            {current.account === null ? null : (
              <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
                {`已登录为 ${current.account}`}
              </Text>
            )}
          </View>
        )
      }}
    </If>
  )
}

function DeviceCodeBody(props: { readonly flow: () => LoginFlow | null; readonly controller: ModelsLoginController }) {
  const auth = () => props.flow()?.auth ?? null
  return (
    <View style={{ gap: 12 }}>
      <Waiting text={props.flow()?.progress ?? '等待在网页上确认…'} />
      <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
        在打开的网页中输入下面的验证码。
      </Text>
      <DeviceCode code={() => auth()?.code ?? ''} />
      <View style={{ flexDirection: 'row', gap: 6 }}>
        <Button
          size="xs"
          variant="soft"
          style={{ gap: 5 }}
          onPress={() => {
            const url = auth()?.url
            if (url !== undefined) void openUrl(url).catch(() => undefined)
          }}
        >
          <Icon name="ExternalLink" color={color('foreground')} size={14} />
          <Text>打开网页</Text>
        </Button>
      </View>
    </View>
  )
}

function BrowserBody(props: { readonly flow: () => LoginFlow | null; readonly controller: ModelsLoginController }) {
  const auth = () => props.flow()?.auth ?? null
  const fallback = () => props.flow()?.fallback ?? null
  return (
    <View style={{ gap: 12 }}>
      <Waiting text={props.flow()?.progress ?? '等待在浏览器中完成授权…'} />
      <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
        {auth()?.instructions ?? '授权页已在浏览器中打开，完成后这里会自动继续。'}
      </Text>
      <AuthLinks url={() => auth()?.url ?? ''} />
      <If when={fallback() !== null}>
        {() => (
          <ManualCode
            prompt={() => fallback() as PromptEvent}
            onSubmit={(value) => {
              const current = fallback()
              if (current !== null) props.controller.answer(current, value)
            }}
          />
        )}
      </If>
    </View>
  )
}

function Waiting(props: { readonly text: string }) {
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ animationName: 'spin', animationDuration: 800, animationIterationCount: 'infinite' }}>
        <Icon name="LoaderCircle" color={color('muted-foreground')} size={14} />
      </View>
      <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>{props.text}</Text>
    </View>
  )
}

function useCopied(): { readonly copied: () => boolean; readonly copy: (text: string) => void } {
  const copied = signal(false)
  let timer: number | undefined
  effect(() => () => {
    if (timer !== undefined) clearTimeout(timer)
  })
  return {
    copied,
    copy: (text: string) => {
      void Clipboard.writeText(text)
        .then(() => {
          copied.set(true)
          if (timer !== undefined) clearTimeout(timer)
          timer = setTimeout(() => copied.set(false), 1500) as unknown as number
        })
        .catch(() => undefined)
    },
  }
}

function AuthLinks(props: { readonly url: () => string }) {
  const { copied, copy } = useCopied()
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      <Button
        size="xs"
        variant="soft"
        style={{ gap: 5 }}
        onPress={() => {
          const url = props.url()
          if (url !== '') void openUrl(url).catch(() => undefined)
        }}
      >
        <Icon name="ExternalLink" color={color('foreground')} size={14} />
        <Text>重新打开</Text>
      </Button>
      <Button size="xs" variant="ghost" style={{ gap: 5 }} onPress={() => copy(props.url())}>
        <Icon name={copied() ? 'Check' : 'Copy'} color={color('foreground')} size={14} />
        <Text>{copied() ? '已复制' : '复制链接'}</Text>
      </Button>
    </View>
  )
}

function DeviceCode(props: { readonly code: () => string }) {
  const { copied, copy } = useCopied()
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 10,
        paddingLeft: 16,
        paddingRight: 12,
        borderWidth: hairline(),
        borderColor: color('divider'),
        borderRadius: 10,
      }}
    >
      <Text
        style={{
          fontFamily: color('font-mono'),
          fontSize: 20,
          lineHeight: 28,
          fontWeight: '600',
          letterSpacing: 2.4,
          color: color('foreground'),
        }}
      >
        {props.code()}
      </Text>
      <Button
        accessibilityLabel="复制验证码"
        size="xs"
        variant="ghost"
        style={{ gap: 5 }}
        onPress={() => copy(props.code())}
      >
        <Icon name={copied() ? 'Check' : 'Copy'} color={color('foreground')} size={14} />
        <Text>{copied() ? '已复制' : '复制'}</Text>
      </Button>
    </View>
  )
}

function PromptForm(props: { readonly prompt: () => PromptEvent; readonly onSubmit: (value: string) => void }) {
  const value = signal('')
  const promptId = () => props.prompt().promptId
  let lastId = promptId()
  effect(() => {
    const id = promptId()
    if (id !== lastId) {
      lastId = id
      value.set('')
    }
  })
  const blocked = () => value().trim() === '' && !props.prompt().allowEmpty
  const submit = () => {
    if (blocked()) return
    props.onSubmit(value().trim())
  }
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>{props.prompt().message}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <TextField
            autoFocus
            value={value()}
            placeholder={props.prompt().placeholder ?? undefined}
            masked={props.prompt().secret}
            accessibilityLabel={props.prompt().message}
            onChange={(next) => value.set(next)}
            onSubmit={submit}
          />
        </View>
        <Button disabled={blocked()} size="sm" onPress={submit}>
          <Text>继续</Text>
        </Button>
      </View>
    </View>
  )
}

function ManualCode(props: { readonly prompt: () => PromptEvent; readonly onSubmit: (value: string) => void }) {
  const open = signal(false)
  return (
    <If when={!open()} else={<ManualCodeForm prompt={props.prompt} onSubmit={props.onSubmit} />}>
      {() => (
        <Text
          role="button"
          onPress={() => open.set(true)}
          style={{ alignSelf: 'flex-start', fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}
        >
          浏览器没有自动跳回？
        </Text>
      )}
    </If>
  )
}

/* 手动回调表单：与 PromptForm 同形，但收在「浏览器没有自动跳回？」后面。 */
function ManualCodeForm(props: { readonly prompt: () => PromptEvent; readonly onSubmit: (value: string) => void }) {
  const value = signal('')
  return (
    <View style={{ gap: 6, paddingTop: 4 }}>
      <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>{props.prompt().message}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <TextField
            autoFocus
            value={value()}
            masked={props.prompt().secret}
            accessibilityLabel={props.prompt().message}
            onChange={(next) => value.set(next)}
            onSubmit={() => {
              if (value().trim() !== '') props.onSubmit(value().trim())
            }}
          />
        </View>
        <Button
          disabled={value().trim() === ''}
          size="sm"
          onPress={() => {
            if (value().trim() !== '') props.onSubmit(value().trim())
          }}
        >
          <Text>继续</Text>
        </Button>
      </View>
    </View>
  )
}
