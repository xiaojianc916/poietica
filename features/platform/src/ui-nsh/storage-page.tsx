import {
  Button,
  ConfirmDialog,
  color,
  hairline,
  Icon,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'

/*
 * 存储页（照 platform 的 storage-page.tsx 与 storage-usage.tsx）：
 * 「占用」卡是总账 + 对账单 —— 一枚总量读数、一枚重新测量按钮，下面是按大小排的账（色签 + 名称 + 读数 + 占比）；
 * 「清理」三行（浏览器缓存 / 内置浏览器数据 / 日志）；「位置」一行打开数据文件夹。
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

  const usage = () => session.usage()
  const segments = () => (usage() === null ? [] : segmentsOf(usage() ?? { entries: [] }))
  const total = () =>
    usage() === null ? null : (usage() ?? { entries: [] }).entries.reduce((sum, entry) => sum + entry.bytes, 0)

  return (
    <SettingsContent testID="settings-storage" title="存储">
      <SettingsPage>
        <SettingsGroup title="占用">
          <View style={{ padding: 14, gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                  <Text style={{ fontSize: 22, lineHeight: 28.6, fontWeight: '550', color: color('foreground') }}>
                    {total() === null ? '正在测量…' : formatBytes(total() ?? 0)}
                  </Text>
                </View>
                <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>
                  {usage() === null
                    ? '读一遍数据根，很快就回来'
                    : `总占用 · 上次测量 ${measuredLabel((usage() ?? { entries: [] }).measuredAt ?? null, Date.now())}`}
                </Text>
              </View>
              <Button
                variant="outline"
                size="xs"
                testID="storage-remeasure"
                disabled={session.busy()}
                onPress={() => void session.load(true)}
              >
                <Icon name="RefreshCw" color={color('foreground')} size={13} />
                <Text>{session.busy() ? '测量中…' : '重新测量'}</Text>
              </Button>
            </View>

            {session.failure()?.where === 'read' ? (
              <Text role="alert" style={{ fontSize: 11, lineHeight: 15.4, color: color('destructive') }}>
                {session.failure()?.text}
              </Text>
            ) : null}

            {usage() === null || segments().length === 0 ? null : (
              <View style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', height: 8, borderRadius: 999, overflow: 'hidden' }}>
                  <Each of={segments()} key={(segment) => segment.label}>
                    {(segment) => (
                      <View style={{ flexGrow: segment().share, backgroundColor: seriesColor(segment().series) }} />
                    )}
                  </Each>
                </View>
                <View>
                  <Each of={segments()} key={(segment) => segment.label}>
                    {(segment, index) => (
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 8,
                          paddingVertical: 5,
                          borderTopWidth: index() === 0 ? 0 : hairline(),
                          borderTopColor: color('settings-divider'),
                        }}
                      >
                        <View
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 999,
                            backgroundColor: seriesColor(segment().series),
                          }}
                        />
                        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: color('foreground') }}>
                          {segment().label}
                        </Text>
                        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>
                          {segment().caption}
                        </Text>
                        <Text
                          style={{
                            width: 52,
                            textAlign: 'right',
                            fontSize: 12,
                            lineHeight: 16,
                            color: color('muted-foreground'),
                          }}
                        >
                          {segment().shareCaption}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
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
}

const TINY = 0.1 * 1024 * 1024
const SHARE_FLOOR = 0.1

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
  if (series < 0) return color('card-divider')
  return SERIES_COLORS[series % SERIES_COLORS.length] ?? '#4099ff'
}

const UNITS = ['B', 'KB', 'MB', 'GB'] as const

/** 与设计系统的 formatBytes 同一写法（B/KB/MB，一位小数），nsh 侧不引 DOM 版入口。 */
function formatBytes(value: number): string {
  let size = value
  let unit = 0
  while (size >= 1024 && unit < UNITS.length - 1) {
    size /= 1024
    unit += 1
  }
  const rounded = size >= 100 ? String(Math.round(size)) : size.toFixed(1).replace(/\.0$/u, '')
  return `${rounded} ${UNITS[unit] ?? 'B'}`
}

function measuredLabel(at: number | null, now: number): string {
  if (at === null) return '还没有量过'
  const stamp = new Date(at)
  const time = `${String(stamp.getHours()).padStart(2, '0')}:${String(stamp.getMinutes()).padStart(2, '0')}`
  if (sameDay(stamp, new Date(now))) return `今天 ${time}`
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameDay(stamp, yesterday)) return `昨天 ${time}`
  return `${String(stamp.getMonth() + 1)} 月 ${String(stamp.getDate())} 日 ${time}`
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : '未知原因'
}
