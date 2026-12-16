import { UsagePage } from '@poietica/feature-usage/ui-nsh'
import { UsageSession } from '@poietica/feature-usage/ui-nsh/session'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 用量页夹具：走真实 UsagePage + UsageSession，Core 替身回最近 7 天的按天 token / 按模型 token / 消息数。
 * 曲线形状照参考图（12/9 低、12/10 峰、12/11 谷、12/12 高、12/13–14 低平、12/15 高），用来核对折线、网格与日期轴。
 */

function dayKey(offset: number): string {
  const now = new Date()
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${String(date.getFullYear())}-${month}-${day}`
}

function lastSevenDays(): readonly string[] {
  return [-6, -5, -4, -3, -2, -1, 0].map(dayKey)
}

const DAYS = lastSevenDays()
const TOKEN_VALUES = [15_000, 150_000, 10_000, 320_000, 5_000, 5_000, 290_000]
const MODEL = 'workbuddy/deepseek-v4.1-flash'

class FixtureCore {
  readonly modelRequests = signal<readonly string[]>([])

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'usage.tokenDays') {
      return {
        days: DAYS.map((day, index) => ({ day, tokens: TOKEN_VALUES[index] ?? 0 })),
      } as T
    }
    if (method === 'usage.modelDays') {
      const range = params as { from: string; to: string }
      this.modelRequests.update((list) => [...list, `${range.from}..${range.to}`])
      return {
        rows: DAYS.map((day, index) => ({ day, model: MODEL, tokens: TOKEN_VALUES[index] ?? 0 })),
      } as T
    }
    if (method === 'usage.messageCount') {
      return {
        days: DAYS.map((day, index) => ({ day, count: index + 1 })),
      } as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

const core = new FixtureCore()
const session = new UsageSession(core)
void session.start()
const DAY_OFFSETS = [-2, -1, 0]
const THREAD_TIMES = DAY_OFFSETS.map((offset) => Date.now() + offset * 86_400_000)

function UsageApp() {
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 800, height: 900 }} restoreBounds={false}>
      <View style={{ width: 800, height: 900, flexDirection: 'column' }}>
        <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8 }}>
          <Text testID="fixture-requests" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.modelRequests().join('|')}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <UsagePage
            session={session}
            threadTimes={() => THREAD_TIMES}
            modelNames={() => new Map([[MODEL, 'DeepSeek-V4.1-Flash']])}
          />
        </View>
      </View>
    </Window>
  )
}

mount(UsageApp)
