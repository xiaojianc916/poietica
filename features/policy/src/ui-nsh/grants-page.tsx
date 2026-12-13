import { Button, color, Icon, SettingsContent, SettingsGroup, SettingsPage } from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'

/*
 * 授权管理页（照 policy/src/ui/grants-page.tsx 与 grants.css）：
 * 一张卡里逐行列放行记录（工具名等宽、会话前 12 位 + 到期时刻），行尾一枚「撤销」。
 * 空态是一块 96 高的卡面（居中、卡底 + 卡线）；失败与成功各一条横幅。
 */

export interface PolicyGrantView {
  readonly id: string
  readonly sessionKey: string
  readonly toolName: string
  readonly createdAt: number
  readonly expiresAt: number
}

export interface PolicyGrantsCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

export class PolicyGrantsSession {
  readonly grants = signal<readonly PolicyGrantView[] | null>(null)
  readonly failure = signal<string | null>(null)
  readonly revoked = signal<string | null>(null)
  readonly busy = signal<string | null>(null)
  readonly #core: PolicyGrantsCore
  #closed = false

  constructor(core: PolicyGrantsCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
  }

  /** 只读列表、只管列表：不顺手清 failure —— 撤销一条已经不存在的记录时正要靠那条说明。 */
  async load(): Promise<void> {
    try {
      const result = await this.#core.request<{ grants: readonly PolicyGrantView[] }>('policy.grants.list', {})
      if (this.#closed) return
      this.grants.set(result.grants)
    } catch (error) {
      if (!this.#closed) this.failure.set(`授权记录读取失败：${messageOf(error)}`)
    }
  }

  async revoke(grant: PolicyGrantView): Promise<void> {
    this.busy.set(grant.id)
    this.revoked.set(null)
    this.failure.set(null)
    try {
      const result = await this.#core.request<{ revoked: boolean }>('policy.grants.revoke', { grantId: grant.id })
      if (this.#closed) return
      if (!result.revoked) this.failure.set('这条授权已经不存在了；列表已刷新。')
      else this.revoked.set(`已撤销 ${grant.toolName} 的放行；下次执行会重新询问。`)
      await this.load()
    } catch (error) {
      if (!this.#closed) this.failure.set(`撤销失败：${messageOf(error)}`)
    } finally {
      if (!this.#closed) this.busy.set(null)
    }
  }
}

export function PolicyGrantsPage(props: { readonly session: PolicyGrantsSession }) {
  const session = props.session

  effect(() => {
    void session.load()
  })

  const grants = () => session.grants()

  return (
    <SettingsContent testID="policy-grants" title="授权管理">
      <SettingsPage>
        <SettingsGroup>
          {session.failure() === null ? null : (
            <Banner text={session.failure() ?? ''} tone="error" onDismiss={() => session.failure.set(null)} />
          )}
          {session.revoked() === null ? null : (
            <Banner text={session.revoked() ?? ''} tone="success" onDismiss={() => session.revoked.set(null)} />
          )}

          {grants() === null ? (
            <EmptyState text="正在读取…" />
          ) : (grants() ?? []).length === 0 ? (
            <EmptyState text="没有生效中的放行记录" />
          ) : (
            <Each of={grants() ?? []} key={(grant) => grant.id}>
              {(grant, index) => (
                <GrantRow
                  grant={grant()}
                  divided={index() > 0}
                  busy={session.busy() === grant().id}
                  onRevoke={() => void session.revoke(grant())}
                />
              )}
            </Each>
          )}
        </SettingsGroup>
      </SettingsPage>
    </SettingsContent>
  )
}

function GrantRow(props: { grant: PolicyGrantView; divided: boolean; busy: boolean; onRevoke: () => void }) {
  return (
    <View
      testID={`policy-grant-${props.grant.id}`}
      style={{
        position: 'relative',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        paddingVertical: 11,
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
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Text style={{ fontFamily: MONO, fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('foreground') }}>
          {props.grant.toolName}
        </Text>
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>
          {`会话 ${props.grant.sessionKey.slice(0, 12)} · 到期 ${expiryOf(props.grant.expiresAt)}`}
        </Text>
      </View>
      <Button variant="dangerSoft" size="xs" disabled={props.busy} onPress={props.onRevoke}>
        <Text>{props.busy ? '撤销中…' : '撤销'}</Text>
      </Button>
    </View>
  )
}

/* 空态：与「已归档的聊天」同一块卡面（居中、96 高、卡底 + 一圈卡线）。 */
function EmptyState(props: { readonly text: string }) {
  return (
    <View
      style={{
        minHeight: 96,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 16,
        paddingHorizontal: 14,
        borderWidth: 1,
        borderColor: color('card-frame'),
        borderRadius: 10,
        backgroundColor: color('card'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: color('muted-foreground') }}>
        {props.text}
      </Text>
    </View>
  )
}

function Banner(props: { readonly text: string; readonly tone: 'error' | 'success'; readonly onDismiss: () => void }) {
  return (
    <View
      style={{
        marginBottom: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: props.tone === 'error' ? color('destructive') : color('success'),
      }}
    >
      <Icon
        name={props.tone === 'error' ? 'CircleAlert' : 'CircleCheck'}
        color={props.tone === 'error' ? color('destructive') : color('success')}
        size={16}
      />
      <Text style={{ flex: 1, fontSize: 12, lineHeight: 17.4, color: color('foreground') }}>{props.text}</Text>
      <View
        role="button"
        accessibilityLabel="关闭提示"
        onPress={props.onDismiss}
        hoverStyle={{ backgroundColor: color('control-hover') }}
        style={{ width: 20, height: 20, borderRadius: 5, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="X" color={color('muted-foreground')} size={14} />
      </View>
    </View>
  )
}

const MONO = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'

function expiryOf(at: number): string {
  const date = new Date(at)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hour = String(date.getHours()).padStart(2, '0')
  const minute = String(date.getMinutes()).padStart(2, '0')
  return `${String(date.getFullYear())}-${month}-${day} ${hour}:${minute}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
