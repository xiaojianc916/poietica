import {
  Button,
  color,
  hairline,
  Icon,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  ToggleRow,
} from '@poietica/design-system/nsh'
import { appInfo, Clipboard, effect, signal, Text, View } from 'nsh'

/*
 * 关于页（照 platform 的 about-page.tsx）：
 * 版本卡（名称 + Version + 一句构建说明）、四条架构原则（01–04 竖排）、明细表（桌面运行时 / 设置存储 / 软件目录 / Agent 引擎）、
 * 「诊断」组（复制诊断信息 / 打开数据文件夹）。
 *
 * 「诊断与更新」组由装配层注入偏好读写（原版由 update 功能贡献到关于页），位置在明细表之后、诊断组之前。
 */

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
}

export interface AboutPageProps {
  readonly core: AboutCore
  readonly coreState: string
  readonly coreAttempt: number
  readonly dataRoot: string
  /** 软件更新的开关：取值函数保证偏好刚读回或刚写入时开关跟着变。 */
  readonly updates?: {
    readonly autoCheck: () => boolean
    readonly onAutoCheckChange: (checked: boolean) => void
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
}

export function AboutPage(props: AboutPageProps) {
  const info = appInfo()
  const diagnostics = signal<CoreDiagnosticsView | null>(null)
  const copied = signal(false)

  effect(() => {
    void props.core
      .request<CoreDiagnosticsView>('diagnostics.core')
      .then((value) => diagnostics.set(value))
      .catch(() => undefined)
  })

  const copyDiagnostics = (): void => {
    const text = JSON.stringify(
      { app: { version: info.version, dataRoot: props.dataRoot }, core: diagnostics() },
      null,
      2,
    )
    void Clipboard.writeText(text)
      .then(() => {
        copied.set(true)
      })
      .catch(() => undefined)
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
            borderColor: color('settings-frame'),
            borderRadius: 10,
            backgroundColor: color('card'),
          }}
        >
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 13, lineHeight: 17.5, fontWeight: '550', color: color('foreground') }}>
              Poietica
            </Text>
            <Text testID="about-version" style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>
              {`Version ${info.version ?? '…'}`}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
              {`使用 nsh 与 Bun 构建（${info.development ? '开发版' : '打包版'}）。`}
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
                  borderColor: color('settings-frame'),
                  borderRadius: 10,
                  backgroundColor: color('card'),
                }}
              >
                <Text style={{ fontSize: 10, lineHeight: 14, color: color('muted-foreground') }}>
                  {principle().index}
                </Text>
                <Text style={{ fontSize: 13, lineHeight: 17.5, fontWeight: '550', color: color('foreground') }}>
                  {principle().title}
                </Text>
                <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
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
            borderColor: color('settings-frame'),
            borderRadius: 10,
            backgroundColor: color('card'),
            gap: 8,
          }}
        >
          <Detail label="桌面运行时" value="nsh" />
          <Detail label="设置存储" value="JSON（应用设置）" />
          <Detail label="软件目录" value={props.dataRoot} testID="about-dataroot" />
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
            <Button variant="soft" size="xs" onPress={copyDiagnostics}>
              <Icon name={copied() ? 'Check' : 'Copy'} color={color('foreground')} size={13} />
              <Text>{copied() ? '已复制' : '复制'}</Text>
            </Button>
          </SettingsRow>
          <SettingsRow label="打开数据文件夹" description="打开应用的数据根目录" divided>
            <Button
              variant="soft"
              size="xs"
              onPress={() => {
                void props.core.request('storage.openDataFolder', {}).catch(() => undefined)
              }}
            >
              <Text>打开</Text>
            </Button>
          </SettingsRow>
        </SettingsGroup>
      </SettingsPage>
    </SettingsContent>
  )
}

function Detail(props: { readonly label: string; readonly value: string; readonly testID?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
      <Text style={{ width: 88, flexShrink: 0, fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>
        {props.label}
      </Text>
      <Text
        testID={props.testID}
        style={{ flex: 1, fontSize: 12, lineHeight: 17.4, numberOfLines: 1, color: color('foreground') }}
      >
        {props.value}
      </Text>
    </View>
  )
}
