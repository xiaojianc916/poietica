import { hairline, Icon, SettingsGroup, SettingsRow } from '@poietica/design-system'
import { Animated, createAnimatedValue, Easing, effect, signal, Text, token, View } from 'nsh'
import { Button, Progress, Spinner } from 'nsh-ui'

export interface PythonStatusView {
  readonly state: 'absent' | 'outdated' | 'downloading' | 'installing' | 'ready' | 'failed'
  readonly progress: number | null
  readonly version: string | null
  readonly interpreter: string | null
  readonly error: { readonly code: string; readonly message: string } | null
}

export interface PythonCore {
  request<T>(method: string, params?: unknown): Promise<T>
  on?(method: string, listener: (params: unknown) => void): () => void
}

export class PythonSession {
  readonly status = signal<PythonStatusView | null>(null)
  readonly failure = signal<string | null>(null)
  readonly busy = signal(false)
  readonly installed = signal(false)
  readonly #core: PythonCore
  readonly #unsubscribes: (() => void)[] = []
  #closed = false

  constructor(core: PythonCore) {
    this.#core = core
    if (core.on !== undefined)
      this.#unsubscribes.push(core.on('python.statusChanged', (next) => this.applyStatus(next)))
  }

  dispose(): void {
    this.#closed = true
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
  }

  applyStatus(next: unknown): void {
    if (!this.#closed) this.status.set(next as PythonStatusView)
  }

  async load(): Promise<void> {
    try {
      const next = await this.#core.request<PythonStatusView>('python.status')
      if (!this.#closed) this.status.set(next)
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    }
  }

  async install(): Promise<void> {
    this.busy.set(true)
    this.failure.set(null)
    try {
      const next = await this.#core.request<PythonStatusView>('python.install')
      if (this.#closed) return
      this.status.set(next)
      if (next.state === 'ready') this.installed.set(true)
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }
}

export function PythonKernelGroup(props: { readonly session: PythonSession }) {
  const session = props.session

  effect(() => {
    void session.load()
  })

  effect(() => {
    const state = session.status()?.state
    if (state !== 'downloading' && state !== 'installing') return
    const timer = setInterval(() => void session.load(), 1000)
    return () => clearInterval(timer)
  })

  const copy = () => copyOf(session.status())
  const action = () => actionOf(session.status())
  const working = () => {
    const state = session.status()?.state
    return state === 'downloading' || state === 'installing'
  }

  return (
    <SettingsGroup title="运行时">
      <SettingsRow
        label="Python 内核"
        description={copy().description}
        warning={copy().failure ?? session.failure() ?? undefined}
      >
        {working() ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Spinner size="sm" class="text-muted-foreground" />
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
              {session.status()?.state === 'installing' ? '安装中' : '下载中'}
            </Text>
          </View>
        ) : null}
        {action().kind === 'none' || working() ? null : (
          <Button variant="secondary" size="xs" disabled={session.busy()} onPress={() => void session.install()}>
            {session.busy() ? '处理中…' : action().label}
          </Button>
        )}
      </SettingsRow>

      {working() ? <IndeterminateProgress label={copy().detail ?? '正在安装'} /> : null}

      {copy().detail === null ? null : (
        <View style={{ paddingVertical: 11, paddingHorizontal: 14 }}>
          <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>
            {copy().detail ?? ''}
          </Text>
        </View>
      )}

      {session.installed() ? (
        <View
          style={{
            marginHorizontal: 14,
            marginBottom: 11,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingVertical: 8,
            paddingHorizontal: 10,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            borderWidth: hairline(),
            borderColor: token('success'),
          }}
        >
          <Icon name="CircleCheck" color={token('success')} size={14} />
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>Python 已安装</Text>
          <Button
            variant="ghost"
            class="h-auto justify-start p-0 font-normal"
            accessibilityLabel="关闭提示"
            onPress={() => session.installed.set(false)}
            hoverStyle={{ backgroundColor: token('control-hover') }}
            style={{
              width: 18,
              height: 18,
              borderRadius: token('radius-sm'),
              borderCurve: 'continuous',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="X" color={token('muted-foreground')} size={12} />
          </Button>
        </View>
      ) : null}
    </SettingsGroup>
  )
}

function IndeterminateProgress(props: { readonly label: string }) {
  const travel = createAnimatedValue(-100)
  effect(() => {
    const animation = Animated.loop(
      Animated.timing(travel, { toValue: 303, duration: 1200, easing: Easing.inOut(Easing.ease) }),
    )
    animation.start()
    return () => animation.stop()
  })
  return (
    <Progress
      indeterminate
      accessibilityLabel={props.label}
      style={{ marginHorizontal: 14, marginBottom: 11 }}
      trackStyle={{
        height: 2,
        width: '100%',
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        overflow: 'hidden',
        backgroundColor: token('card-divider'),
      }}
      indicatorStyle={{
        width: '33%',
        height: 2,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        backgroundColor: token('primary'),
        translate: travel,
      }}
    />
  )
}

interface Copy {
  readonly description: string
  readonly failure: string | null
  readonly detail: string | null
}

function actionOf(status: PythonStatusView | null): {
  readonly kind: 'none' | 'install' | 'repair'
  readonly label: string
} {
  if (status === null) return { kind: 'none', label: '' }
  switch (status.state) {
    case 'absent':
    case 'outdated':
      return { kind: 'install', label: '安装' }
    case 'failed':
      return { kind: 'repair', label: '重新安装' }
    default:
      return { kind: 'none', label: '' }
  }
}

function copyOf(status: PythonStatusView | null): Copy {
  if (status === null) return { description: '正在读取本机 Python 的状态…', failure: null, detail: null }
  const failure = status.error === null ? null : failureText(status.error.message)
  const version = status.version
  switch (status.state) {
    case 'absent':
      return { description: '还没有可用的系统 Python；点「安装」会装到系统里供 agent 使用', failure, detail: null }
    case 'outdated':
      return {
        description: `${version === null ? '本机 Python' : `本机 Python ${version}`} 版本过低；点「安装」会自动升级到最新稳定版`,
        failure,
        detail: null,
      }
    case 'downloading':
      return {
        description: '正在下载 Python 安装包，这一步只发生一次',
        failure,
        detail: `已下载 ${String(Math.round((status.progress ?? 0) * 100))}%`,
      }
    case 'installing':
      return { description: '正在安装 Python，请稍候', failure, detail: null }
    case 'ready':
      return {
        description: `${version === null ? '已就绪' : `已就绪（Python ${version}）`}；agent 跑 Python 代码时用这一份解释器`,
        failure,
        detail: null,
      }
    case 'failed':
      return { description: '上一次安装没有完成；点「安装」重试', failure, detail: null }
  }
}

function failureText(reason: string): string {
  const detail = reason.trim().replace(/^(?:安装失败[：:]\s*)+/u, '')
  return `安装失败：${detail === '' ? '上游没有报出失败原因。' : detail}`
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : '读不到本机 Python 的状态；稍后重试。'
}
