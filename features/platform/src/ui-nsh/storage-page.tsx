import {
  Button,
  ConfirmDialog,
  color,
  Icon,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from '@poietica/design-system/nsh'
import {
  Animated,
  Canvas,
  type CanvasRenderingContext2D,
  createAnimatedValue,
  Easing,
  effect,
  reduceMotion,
  signal,
  Text,
  View,
} from 'nsh'

/*
 * 存储页（照 platform 的 storage-page.tsx 与 storage-usage.tsx）：
 * 「占用」卡是总账 + 对账单 —— 一枚总量读数、一枚重新测量按钮，一条按大小拼起来的短棒总线，
 * 下面是按大小排的账（色签 + 名称 + 点线引导 + 读数 + 占比）；「清理」三行（浏览器缓存 / 内置浏览器数据 /
 * 日志）；「位置」一行打开数据文件夹。
 */

export interface StorageEntryView {
  readonly id: string
  readonly label: string
  readonly bytes: number
  readonly cleanable: 'none' | 'safe' | 'confirm'
}

export interface StorageUsageView {
  readonly entries: readonly StorageEntryView[]
  readonly measuredAt?: number | null
}

export interface StorageCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

/** 一格一色，按契约 id 定档（不按屏幕顺序轮转）；-1 是「内置工具」的灰。 */
const SERIES_BY_ID: Readonly<Record<string, number>> = {
  conversations: 0,
  database: 1,
  'omp-other': 1,
  attachments: 2,
  checkpoints: 0,
  'browser-data': 3,
  'kernel-state': 3,
  logs: 4,
  'kernel-cache': 5,
  tools: -1,
}

const SERIES_COLORS = ['#4099ff', '#46bf72', '#7b5ce5', '#ff5c5c', '#ff8a30', '#42c8c8'] as const

const MB = 1024 * 1024
/* 低于一档的读数写字节：一排「0.1 MB」不如「128 字节」直观。 */
const TINY = 0.1 * MB
/* 占比那列只到 0.1%：再小的一律写「<0.1%」，不四舍五入成 0.0%。 */
const SHARE_FLOOR = 0.1
/* 短棒从左到右接力弹出的节拍：一格比上一格晚 90ms。 */
const DRAW_STEP_MS = 90

export class StorageSession {
  readonly usage = signal<StorageUsageView | null>(null)
  readonly busy = signal(false)
  readonly failure = signal<{ readonly where: 'read' | 'clear'; readonly text: string } | null>(null)
  readonly #core: StorageCore
  #closed = false

  constructor(core: StorageCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
  }

  async load(refresh: boolean): Promise<void> {
    if (refresh) this.busy.set(true)
    this.failure.set(null)
    try {
      const found = await this.#core.request<StorageUsageView>('storage.usage', { refresh })
      if (!this.#closed) this.usage.set(found)
    } catch (error) {
      if (!this.#closed) this.failure.set({ where: 'read', text: `读不到存储占用：${messageOf(error)}` })
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async clear(target: 'cache' | 'logs' | 'browser'): Promise<void> {
    this.busy.set(true)
    this.failure.set(null)
    try {
      await this.#core.request('storage.clear', { target })
      /* 清完必须重扫：缓存里的数字已经不对了。 */
      await this.load(true)
    } catch (error) {
      if (!this.#closed) this.failure.set({ where: 'clear', text: `没有清干净：${messageOf(error)}` })
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async openDataFolder(): Promise<void> {
    try {
      await this.#core.request('storage.openDataFolder', {})
    } catch (error) {
      if (!this.#closed) this.failure.set({ where: 'clear', text: `打不开数据文件夹：${messageOf(error)}` })
    }
  }
}

export function StoragePage(props: { readonly session: StorageSession }) {
  const session = props.session
  const pendingBrowserClear = signal(false)

  effect(() => {
    void session.load(false)
  })

  const usage = (): StorageUsageView | null => session.usage()
  const segments = (): readonly Segment[] => segmentsOf(usage() ?? { entries: [] })
  const total = (): number | null =>
    usage() === null ? null : (usage() ?? { entries: [] }).entries.reduce((sum, entry) => sum + entry.bytes, 0)
  const amount = (): { readonly value: string; readonly unit: string } =>
    total() === null ? { value: '正在测量…', unit: '' } : splitUnit(formatBytes(total() ?? 0))

  return (
    <SettingsContent testID="settings-storage" title="存储">
      <SettingsPage>
        <SettingsGroup title="占用">
          <View style={{ padding: 14, gap: 12 }}>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 16,
              }}
            >
              <View>
                <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
                  <Text
                    testID="storage-total"
                    style={{
                      fontSize: 28,
                      lineHeight: 30.8,
                      fontWeight: '640',
                      fontVariant: ['tabular-nums'],
                      letterSpacing: -0.28,
                      color: color('foreground'),
                      numberOfLines: 1,
                    }}
                  >
                    {amount().value}
                  </Text>
                  {amount().unit === '' ? null : (
                    <Text
                      testID="storage-unit"
                      style={{
                        marginLeft: 5,
                        fontSize: 13,
                        lineHeight: 1.5,
                        fontWeight: '500',
                        color: color('placeholder'),
                      }}
                    >
                      {amount().unit}
                    </Text>
                  )}
                </View>
                <Text
                  testID="storage-meta"
                  style={{
                    marginTop: 4,
                    fontSize: 12,
                    lineHeight: 18,
                    fontVariant: ['tabular-nums'],
                    color: color('placeholder'),
                  }}
                >
                  {metaLabel(usage())}
                </Text>
              </View>
              <Button
                variant="ghost"
                size="xs"
                class="gap-1.5 border border-divider"
                testID="storage-remeasure"
                disabled={session.busy()}
                onPress={() => void session.load(true)}
              >
                <View
                  style={{
                    animationName: session.busy() && !reduceMotion() ? 'spin' : 'none',
                    animationDuration: '1s',
                    animationIterationCount: 'infinite',
                  }}
                >
                  <Icon name="RefreshCw" color={color('foreground')} />
                </View>
                <Text>{session.busy() ? '测量中…' : '重新测量'}</Text>
              </Button>
            </View>

            {session.failure()?.where === 'read' ? (
              <Text role="alert" style={{ fontSize: 11, lineHeight: 15.4, color: color('destructive') }}>
                {session.failure()?.text}
              </Text>
            ) : null}

            {usage() === null ? null : segments().length === 0 ? (
              <Text testID="storage-blank" style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>
                还没有占用的数据。
              </Text>
            ) : (
              <StorageBar segments={segments} measuredAt={() => usage()?.measuredAt ?? 0} />
            )}
          </View>
        </SettingsGroup>

        <SettingsGroup title="清理">
          <SettingsRow
            label="浏览器缓存"
            description="网页与脚本的磁盘缓存，有上限、满了自动淘汰旧的。清完只是下次加载慢一点，登录态不动。"
          >
            <Button variant="soft" size="xs" disabled={session.busy()} onPress={() => void session.clear('cache')}>
              <Text>{session.busy() ? '清理中…' : '清除缓存'}</Text>
            </Button>
          </SettingsRow>
          <SettingsRow
            label="内置浏览器数据"
            description="内置浏览器里所有站点的登录态与本地存储，清完要重新登录。"
            divided
          >
            <Button
              variant="dangerSoft"
              size="xs"
              disabled={session.busy()}
              onPress={() => pendingBrowserClear.set(true)}
            >
              <Text>删除数据</Text>
            </Button>
          </SettingsRow>
          <SettingsRow
            label="日志"
            description="排障用；每天一个文件，只保留最近 7 天。清理会删掉今天以前的日志。"
            divided
          >
            <Button variant="soft" size="xs" disabled={session.busy()} onPress={() => void session.clear('logs')}>
              <Text>清理日志</Text>
            </Button>
          </SettingsRow>
          {session.failure()?.where === 'clear' ? (
            <SettingsRow label="上一步没有完成" description={session.failure()?.text ?? ''} divided />
          ) : null}
        </SettingsGroup>

        <SettingsGroup title="位置">
          <SettingsRow label="数据文件夹" description="打开应用的数据根目录">
            <Button variant="soft" size="xs" disabled={session.busy()} onPress={() => void session.openDataFolder()}>
              <Text>打开</Text>
            </Button>
          </SettingsRow>
        </SettingsGroup>
      </SettingsPage>

      <ConfirmDialog
        open={pendingBrowserClear()}
        testID="storage-clear-browser"
        title="清除内置浏览器数据？"
        description="内置浏览器里所有站点的登录态与本地存储都会消失，且无法撤销。"
        confirmLabel="清除"
        destructive
        onClose={() => pendingBrowserClear.set(false)}
        onConfirm={() => {
          pendingBrowserClear.set(false)
          void session.clear('browser')
        }}
      />
    </SettingsContent>
  )
}

interface Segment {
  readonly label: string
  readonly series: number
  readonly caption: string
  readonly share: number
  readonly shareCaption: string
  readonly bytes: number
}

function StorageBar(props: { readonly segments: () => readonly Segment[]; readonly measuredAt: () => number }) {
  return (
    <View style={{ gap: 10 }}>
      <View
        accessibilityElementsHidden={true}
        testID="storage-ruler"
        style={{ flexDirection: 'row', gap: 4, height: 6 }}
      >
        <Each of={props.segments()} key={(segment) => `${String(props.measuredAt())}::${segment.label}`}>
          {(segment, index) => <RulerSegment segment={segment} index={index} />}
        </Each>
      </View>
      <View>
        <Each of={props.segments()} key={(segment) => segment.label}>
          {(segment) => <LedgerRow segment={segment} />}
        </Each>
      </View>
    </View>
  )
}

function RulerSegment(props: { readonly segment: () => Segment; readonly index: () => number }) {
  const progress = createAnimatedValue(0)
  effect(() => {
    if (reduceMotion()) {
      progress.set(1)
      return
    }
    const rank = props.index()
    let stopped = false
    let animation: ReturnType<typeof Animated.timing> | undefined
    const timer = setTimeout(() => {
      if (stopped) return
      animation = Animated.timing(progress, {
        toValue: 1,
        duration: 420,
        easing: Easing.bezier(0.16, 1, 0.3, 1),
      })
      void animation.start()
    }, rank * DRAW_STEP_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
      animation?.stop()
    }
  })
  return (
    <View
      testID={`storage-segment-${String(props.index())}`}
      style={{
        flexBasis: 0,
        flexGrow: props.segment().share,
        flexShrink: 1,
        minWidth: 3,
        height: 6,
        borderRadius: 3,
        backgroundColor: seriesColor(props.segment().series),
        transformOrigin: 'left center',
        transform: [{ scaleX: progress }],
      }}
    />
  )
}

function LedgerRow(props: { readonly segment: () => Segment }) {
  return (
    <View
      testID={`storage-row-${props.segment().label}`}
      style={{
        display: 'grid',
        gridTemplateColumns: '3px auto minmax(16px, 1fr) auto 52px',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 6,
        paddingHorizontal: 10,
        marginHorizontal: -10,
        borderRadius: 7,
      }}
      hoverStyle={{ backgroundColor: color('control-hover') }}
    >
      <View
        style={{
          width: 3,
          height: 14,
          borderRadius: 1.5,
          backgroundColor: seriesColor(props.segment().series),
        }}
      />
      <Text
        style={{
          fontSize: 12.5,
          lineHeight: 18.75,
          color: color('foreground'),
          numberOfLines: 1,
        }}
      >
        {props.segment().label}
      </Text>
      <Canvas style={{ width: '100%', height: 3 }} draw={drawLeader} />
      <Text
        style={{
          justifySelf: 'end',
          fontSize: 13,
          lineHeight: 19.5,
          fontVariant: ['tabular-nums'],
          textAlign: 'right',
          color: color('foreground'),
          numberOfLines: 1,
        }}
      >
        {props.segment().caption}
      </Text>
      <Text
        style={{
          justifySelf: 'end',
          fontSize: 12,
          lineHeight: 18,
          fontVariant: ['tabular-nums'],
          textAlign: 'right',
          color: color('placeholder'),
          numberOfLines: 1,
        }}
      >
        {props.segment().shareCaption}
      </Text>
    </View>
  )
}

function drawLeader(cx: CanvasRenderingContext2D, size: { readonly width: number; readonly height: number }): void {
  cx.clearRect(0, 0, size.width, size.height)
  cx.fillStyle = color('divider')
  for (let x = 3; x < size.width; x += 6) {
    cx.beginPath()
    cx.arc(x, 1.5, 1, 0, Math.PI * 2)
    cx.fill()
  }
}

/* 同名两格并一格（数据库 + agent 数据都叫「Agent 数据」），只留真占了地方的，从大到小读。 */
function segmentsOf(usage: StorageUsageView): readonly Segment[] {
  const merged: { id: string; label: string; bytes: number }[] = []
  for (const entry of usage.entries) {
    const seen = merged.find((item) => item.label === entry.label)
    if (seen === undefined) merged.push({ id: entry.id, label: entry.label, bytes: entry.bytes })
    else seen.bytes += entry.bytes
  }
  const list = merged.filter((item) => item.bytes > 0)
  const sum = list.reduce((acc, item) => acc + item.bytes, 0)
  const total = usage.entries.reduce((acc, entry) => acc + entry.bytes, 0)
  const sizes = list.map((item) => (sum > 0 ? (item.bytes / sum) * total : 0))
  /* 一段至少留 0.2%：几百字节的那几格按比例会被压没。 */
  const widths = sizes.map((size) => (total > 0 ? Math.max(0.2, (size / total) * 100) : 0))
  const scale = widths.reduce((acc, width) => acc + width, 0)

  return list
    .map((item, index) => {
      const percent = total > 0 ? ((sizes[index] ?? 0) / total) * 100 : 0
      return {
        label: item.label,
        series: SERIES_BY_ID[item.id] ?? 0,
        caption: item.bytes >= TINY ? formatBytes(item.bytes) : `${String(item.bytes)} 字节`,
        share: scale > 0 ? ((widths[index] ?? 0) / scale) * 100 : 0,
        shareCaption: percent >= SHARE_FLOOR ? `${percent.toFixed(1)}%` : '<0.1%',
        bytes: item.bytes,
      }
    })
    .sort((left, right) => right.bytes - left.bytes)
}

function seriesColor(series: number): string {
  if (series < 0) return color('divider')
  return SERIES_COLORS[series % SERIES_COLORS.length] ?? '#4099ff'
}

const BYTES_FORMAT = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })

/** 原设计系统 formatBytes 的逐字写法：B / KB / MB，一位小数，数字与单位之间是 U+00A0。 */
function formatBytes(value: number): string {
  if (value < 1024) return `${BYTES_FORMAT.format(value)}\u00A0B`
  if (value < 1024 * 1024) return `${BYTES_FORMAT.format(value / 1024)}\u00A0KB`
  return `${BYTES_FORMAT.format(value / (1024 * 1024))}\u00A0MB`
}

/** 原版的 splitUnit：按最后一个空格切开数字与单位（U+00A0 不会被切开，行为与原版一致）。 */
function splitUnit(text: string): { value: string; unit: string } {
  const at = text.lastIndexOf(' ')
  return at === -1 ? { value: text, unit: '' } : { value: text.slice(0, at), unit: text.slice(at + 1) }
}

function metaLabel(usage: StorageUsageView | null): string {
  if (usage === null) return '读一遍数据根，很快就回来'
  return `总占用 · 上次测量 ${measuredLabel(usage.measuredAt ?? null, Date.now())}`
}

function measuredLabel(at: number | null, now: number): string {
  if (at === null) return '还没有量过'
  const stamp = new Date(at)
  const time = `${pad2(stamp.getHours())}:${pad2(stamp.getMinutes())}`
  if (sameDay(stamp, new Date(now))) return `今天 ${time}`
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameDay(stamp, yesterday)) return `昨天 ${time}`
  return `${String(stamp.getMonth() + 1)} 月 ${String(stamp.getDate())} 日 ${time}`
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : '未知原因'
}
