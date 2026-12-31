import { SettingsContent, SettingsGroup, SettingsPage, SettingsRow } from '@poietica/ui/controls'
import {
  Animated,
  Canvas,
  type CanvasRenderingContext2D,
  computed,
  createAnimatedValue,
  Easing,
  effect,
  reduceMotion,
  signal,
  Text,
  token,
  View,
} from 'nsh'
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
} from 'nsh-ui'
import type { StorageEntryId, StorageUsage } from '../../contract/diagnostics'

export interface StorageCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

const SERIES_BY_ID: Readonly<Record<StorageEntryId, number>> = {
  conversations: 0,
  database: 1,
  'omp-other': 1,
  attachments: 2,
  checkpoints: 0,
  'browser-data': 3,
  logs: 4,
  'kernel-cache': 5,
  tools: -1,
}

const SERIES_KEYS = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6'] as const

const MB = 1024 * 1024
const TINY = 0.1 * MB
const SHARE_FLOOR = 0.1
const DRAW_STEP_MS = 90

export class StorageSession {
  readonly usage = signal<StorageUsage | null>(null)
  readonly busy = signal(false)
  readonly failure = signal<{ readonly where: 'read' | 'clear' | 'open'; readonly text: string } | null>(null)
  readonly #core: StorageCore
  #closed = false
  #seq = 0

  constructor(core: StorageCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
  }

  async load(refresh: boolean): Promise<void> {
    const seq = ++this.#seq
    if (refresh) this.busy.set(true)
    this.failure.set(null)
    try {
      const found = await this.#core.request<StorageUsage>('storage.usage', { refresh })
      if (this.#active(seq)) this.usage.set(found)
    } catch (error) {
      this.#fail(seq, 'read', `读不到存储占用：${messageOf(error)}`)
    } finally {
      if (this.#active(seq)) this.busy.set(false)
    }
  }

  async clear(target: 'cache' | 'logs' | 'browser'): Promise<void> {
    const seq = ++this.#seq
    this.busy.set(true)
    this.failure.set(null)
    try {
      await this.#core.request('storage.clear', { target })
      await this.#reload(seq)
    } catch (error) {
      this.#fail(seq, 'clear', `没有清干净：${messageOf(error)}`)
    } finally {
      if (this.#active(seq)) this.busy.set(false)
    }
  }

  async openDataFolder(): Promise<void> {
    this.failure.set(null)
    try {
      await this.#core.request('storage.openDataFolder', {})
    } catch (error) {
      if (!this.#closed) this.failure.set({ where: 'open', text: messageOf(error) })
    }
  }

  async #reload(seq: number): Promise<void> {
    try {
      const found = await this.#core.request<StorageUsage>('storage.usage', { refresh: true })
      if (this.#active(seq)) this.usage.set(found)
    } catch (error) {
      this.#fail(seq, 'read', `读不到存储占用：${messageOf(error)}`)
    }
  }

  #active(seq: number): boolean {
    return !this.#closed && seq === this.#seq
  }

  #fail(seq: number, where: 'read' | 'clear', text: string): void {
    if (this.#active(seq)) this.failure.set({ where, text })
  }
}

export function StoragePage(props: { readonly session: StorageSession }) {
  const session = props.session
  const pendingBrowserClear = signal(false)

  effect(() => {
    void Promise.resolve().then(() => session.load(false))
  })

  const usage = (): StorageUsage | null => session.usage()
  const segments = computed(() => segmentsOf(usage()))
  const amount = computed((): { readonly value: string; readonly unit: string } => {
    const current = usage()
    if (current === null) return { value: '正在测量…', unit: '' }
    const bytes = current.entries.reduce((sum, entry) => sum + entry.bytes, 0)
    return splitUnit(formatBytes(bytes))
  })
  const meta = computed(() => metaLabel(usage()))
  const measuredAt = computed(() => usage()?.measuredAt ?? 0)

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
                      color: token('foreground'),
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
                        color: token('placeholder'),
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
                    color: token('placeholder'),
                  }}
                >
                  {meta()}
                </Text>
              </View>
              <Button
                variant="secondary"
                size="xs"
                class="gap-1.5"
                testID="storage-remeasure"
                loading={session.busy()}
                onPress={() => void session.load(true)}
              >
                {session.busy() ? '测量中…' : '重新测量'}
              </Button>
            </View>

            {session.failure()?.where === 'read' ? (
              <Text role="alert" style={{ fontSize: 11, lineHeight: 15.4, color: token('destructive') }}>
                {session.failure()?.text}
              </Text>
            ) : null}

            {usage() === null ? null : segments().length === 0 ? (
              <Text testID="storage-blank" style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
                还没有占用的数据。
              </Text>
            ) : (
              <StorageBar segments={segments} measuredAt={measuredAt} />
            )}
          </View>
        </SettingsGroup>

        <SettingsGroup title="清理">
          <SettingsRow
            label="浏览器缓存"
            description="网页与脚本的磁盘缓存，有上限、满了自动淘汰旧的。清完只是下次加载慢一点，登录态不动。"
          >
            <Button variant="secondary" size="xs" disabled={session.busy()} onPress={() => void session.clear('cache')}>
              {session.busy() ? '清理中…' : '清除缓存'}
            </Button>
          </SettingsRow>
          <SettingsRow
            label="内置浏览器数据"
            description="内置浏览器里所有站点的登录态与本地存储，清完要重新登录。"
            divided
          >
            <Button
              variant="destructive"
              size="xs"
              disabled={session.busy()}
              onPress={() => pendingBrowserClear.set(true)}
            >
              删除数据
            </Button>
          </SettingsRow>
          <SettingsRow
            label="日志"
            description="排障用；每天一个文件，只保留最近 7 天。清理会删掉今天以前的日志。"
            divided
          >
            <Button variant="secondary" size="xs" disabled={session.busy()} onPress={() => void session.clear('logs')}>
              清理日志
            </Button>
          </SettingsRow>
          {session.failure()?.where === 'clear' ? (
            <SettingsRow label="上一步没有完成" description={session.failure()?.text ?? ''} divided />
          ) : null}
        </SettingsGroup>

        <SettingsGroup title="位置">
          <SettingsRow label="数据文件夹" description="打开应用的数据根目录">
            <Button
              variant="secondary"
              size="xs"
              disabled={session.busy()}
              onPress={() => void session.openDataFolder()}
            >
              打开
            </Button>
          </SettingsRow>
          {session.failure()?.where === 'open' ? (
            <SettingsRow label="打不开数据文件夹" description={session.failure()?.text ?? ''} divided />
          ) : null}
        </SettingsGroup>
      </SettingsPage>

      <AlertDialog
        open={pendingBrowserClear()}
        onOpenChange={(event) => {
          if (!event.open) pendingBrowserClear.set(false)
        }}
      >
        <AlertDialogContent testID="storage-clear-browser" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>清除内置浏览器数据？</AlertDialogTitle>
            <AlertDialogDescription>
              内置浏览器里所有站点的登录态与本地存储都会消失，且无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => pendingBrowserClear.set(false)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              variant="destructive"
              onPress={() => {
                pendingBrowserClear.set(false)
                void session.clear('browser')
              }}
            >
              清除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 420,
      delay: props.index() * DRAW_STEP_MS,
      easing: Easing.bezier(0.16, 1, 0.3, 1),
    })
    void animation.start()
    return () => animation.stop()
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
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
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
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
      }}
      hoverStyle={{ backgroundColor: token('control-hover') }}
    >
      <View
        style={{
          width: 3,
          height: 14,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: seriesColor(props.segment().series),
        }}
      />
      <Text
        style={{
          fontSize: 12.5,
          lineHeight: 18.75,
          color: token('foreground'),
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
          color: token('foreground'),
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
          color: token('placeholder'),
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
  cx.fillStyle = token('divider')
  for (let x = 3; x < size.width; x += 6) {
    cx.beginPath()
    cx.arc(x, 1.5, 1, 0, Math.PI * 2)
    cx.fill()
  }
}

function segmentsOf(usage: StorageUsage | null): readonly Segment[] {
  if (usage === null) return []
  const merged = new Map<string, { readonly series: number; readonly label: string; bytes: number }>()
  for (const entry of usage.entries) {
    const seen = merged.get(entry.label)
    if (seen === undefined) {
      merged.set(entry.label, { series: SERIES_BY_ID[entry.id], label: entry.label, bytes: entry.bytes })
    } else {
      seen.bytes += entry.bytes
    }
  }
  const list = [...merged.values()].filter((item) => item.bytes > 0)
  const total = usage.entries.reduce((acc, entry) => acc + entry.bytes, 0)
  const widths = list.map((item) => (total > 0 ? Math.max(0.2, (item.bytes / total) * 100) : 0))
  const scale = widths.reduce((acc, width) => acc + width, 0)

  return list
    .map((item, index) => {
      const percent = total > 0 ? (item.bytes / total) * 100 : 0
      return {
        label: item.label,
        series: item.series,
        caption: item.bytes >= TINY ? formatBytes(item.bytes) : `${String(item.bytes)} 字节`,
        share: scale > 0 ? ((widths[index] ?? 0) / scale) * 100 : 0,
        shareCaption: percent >= SHARE_FLOOR ? `${percent.toFixed(1)}%` : '<0.1%',
        bytes: item.bytes,
      }
    })
    .sort((left, right) => right.bytes - left.bytes)
}

function seriesColor(series: number): string {
  if (series < 0) return token('divider')
  return token(SERIES_KEYS[series % SERIES_KEYS.length] ?? 'chart-1')
}

const BYTES_FORMAT = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })

function formatBytes(value: number): string {
  if (value < 1024) return `${BYTES_FORMAT.format(value)}\u00A0B`
  if (value < 1024 * 1024) return `${BYTES_FORMAT.format(value / 1024)}\u00A0KB`
  return `${BYTES_FORMAT.format(value / (1024 * 1024))}\u00A0MB`
}

function splitUnit(text: string): { value: string; unit: string } {
  const at = text.lastIndexOf(' ')
  return at === -1 ? { value: text, unit: '' } : { value: text.slice(0, at), unit: text.slice(at + 1) }
}

function metaLabel(usage: StorageUsage | null): string {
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
