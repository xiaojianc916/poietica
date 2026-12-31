import {
  copyFeedback,
  hairline,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  ToggleRow,
} from '@poietica/design-system'
import { appInfo, effect, signal, Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'

export interface AboutCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

export interface CoreDiagnosticsView {
  readonly coreVersion: string
  readonly engineVersion: string
  readonly dataRoot: string
  readonly ompRoot: string
  readonly dirs: Readonly<Record<string, string>>
  readonly dataMode: { readonly mode: 'readWrite' } | { readonly mode: 'readOnly'; readonly reason: string }
  readonly containment: { readonly level: 'job' | 'off'; readonly reason: string | null }
}

export interface AboutPageProps {
  readonly core: AboutCore
  readonly coreState: string
  readonly coreAttempt: number
  readonly dataRoot: string
  readonly updates?: {
    readonly autoCheck: () => boolean
    readonly onAutoCheckChange: (event: { checked: boolean }) => void
  }
}

const PRINCIPLES = [
  { index: '01', title: 'Agent 引擎', description: '业务只认引擎端口，不绑定具体实现' },
  { index: '02', title: '本地优先', description: '数据全部留在本机，不上传任何内容' },
  { index: '03', title: '安全可靠', description: '三进程相互隔离，崩溃后自动恢复' },
  { index: '04', title: '高性能', description: '长任务交给独立进程，界面始终流畅' },
] as const

const CORE_STATE_TEXT: Readonly<Record<string, string>> = {
  starting: '正在启动',
  ready: '已就绪',
  restarting: '正在重新连接',
  failed: '引擎不可用',
  stopped: '已停止',
  incompatible: '版本不匹配，请安装完整安装包',
}

export function AboutPage(props: AboutPageProps) {
  const info = appInfo()
  const diagnostics = signal<CoreDiagnosticsView | null>(null)
  const { copied, copy } = copyFeedback(1500)

  effect(() => {
    void props.core
      .request<CoreDiagnosticsView>('diagnostics.core')
      .then((value) => diagnostics.set(value))
      .catch(() => undefined)
  })

  const copyDiagnostics = (): void => {
    copy(JSON.stringify({ app: { version: info.version, dataRoot: props.dataRoot }, core: diagnostics() }, null, 2))
  }

  return (
    <SettingsContent testID="settings-about" title="关于">
      <SettingsPage>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 14,
            paddingVertical: 16,
            paddingHorizontal: 14,
            borderWidth: hairline(),
            borderColor: token('card-frame'),
            borderRadius: token('radius-lg'),
            borderCurve: 'continuous',
            backgroundColor: token('card'),
          }}
        >
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 13, lineHeight: 17.5, fontWeight: '550', color: token('foreground') }}>
              Poietica
            </Text>
            <Text testID="about-version" style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>
              {`Version ${info.version ?? '…'}`}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('muted-foreground') }}>
              {`使用 nsh 与 Bun 构建（${info.development ? '开发版' : '正式版'}）`}
            </Text>
          </View>
        </View>

        <View style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <Each of={PRINCIPLES} key={(principle) => principle.index}>
            {(principle) => (
              <View
                style={{
                  gap: 2,
                  paddingVertical: 12,
                  paddingHorizontal: 14,
                  borderWidth: hairline(),
                  borderColor: token('card-frame'),
                  borderRadius: token('radius-lg'),
                  borderCurve: 'continuous',
                  backgroundColor: token('card'),
                }}
              >
                <Text style={{ fontSize: 10, lineHeight: 14, color: token('muted-foreground') }}>
                  {principle().index}
                </Text>
                <Text style={{ fontSize: 13, lineHeight: 17.5, fontWeight: '550', color: token('foreground') }}>
                  {principle().title}
                </Text>
                <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('muted-foreground') }}>
                  {principle().description}
                </Text>
              </View>
            )}
          </Each>
        </View>

        <View
          style={{
            paddingVertical: 10,
            paddingHorizontal: 14,
            borderWidth: hairline(),
            borderColor: token('card-frame'),
            borderRadius: token('radius-lg'),
            borderCurve: 'continuous',
            backgroundColor: token('card'),
            gap: 8,
          }}
        >
          <Detail label="桌面运行时" value="nsh" />
          <Detail label="设置存储" value="JSON（应用设置）" />
          <Detail label="软件目录" value={props.dataRoot} testID="about-dataroot" />
          <Detail label="资源约束" value={containmentText(diagnostics())} testID="about-containment" />
          <Detail
            label="Agent 引擎"
            value={
              props.coreState === 'restarting'
                ? `${CORE_STATE_TEXT[props.coreState] ?? props.coreState}（第 ${String(props.coreAttempt)} 次）`
                : (CORE_STATE_TEXT[props.coreState] ?? props.coreState)
            }
            testID="about-core-status"
          />
        </View>

        {props.updates === undefined ? null : (
          <SettingsGroup title="诊断与更新">
            <ToggleRow
              testID="about-auto-check"
              label="自动检查软件更新"
              description="启动时向更新服务查询新版本"
              checked={props.updates.autoCheck()}
              onChange={props.updates.onAutoCheckChange}
            />
          </SettingsGroup>
        )}

        <SettingsGroup title="诊断">
          <SettingsRow label="复制诊断信息" description="把版本与引擎目录复制到剪贴板，便于排查">
            <Button variant="secondary" size="xs" onPress={copyDiagnostics}>
              {copied() ? '已复制' : '复制'}
            </Button>
          </SettingsRow>
          <SettingsRow label="打开数据文件夹" description="打开应用的数据根目录" divided>
            <Button
              variant="secondary"
              size="xs"
              onPress={() => {
                void props.core.request('storage.openDataFolder', {}).catch(() => undefined)
              }}
            >
              打开
            </Button>
          </SettingsRow>
        </SettingsGroup>
      </SettingsPage>
    </SettingsContent>
  )
}

function containmentText(diagnostics: CoreDiagnosticsView | null): string {
  if (diagnostics === null) return '读取中'
  if (diagnostics.containment.level === 'job') return 'Job Object（进程树资源上限）'
  return diagnostics.containment.reason === null
    ? '未启用（当前环境不要求）'
    : `未启用（${diagnostics.containment.reason}）`
}

function Detail(props: { readonly label: string; readonly value: string; readonly testID?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
      <Text style={{ width: 88, flexShrink: 0, fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>
        {props.label}
      </Text>
      <Text
        testID={props.testID}
        style={{ flex: 1, fontSize: 12, lineHeight: 17.4, numberOfLines: 1, color: token('foreground') }}
      >
        {props.value}
      </Text>
    </View>
  )
}
