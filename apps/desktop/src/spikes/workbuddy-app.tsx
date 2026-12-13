import { WorkBuddyPage, WorkBuddySession } from '@poietica/feature-workbuddy/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 反向代理页夹具：一个浏览器账号（已签到、有积分窗口）+ 一个 API Key 账号（无积分）+ 反代状态。
 */

class FixtureCore {
  readonly preferred = signal('a1')
  readonly actions = signal('')

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'workbuddy.snapshot') {
      return {
        autoCheckin: true,
        proxy: {
          enabled: true,
          running: true,
          endpoint: 'http://127.0.0.1:7788/v1',
          providerState: 'registered',
          providerMessage: null,
        },
        accounts: [
          {
            id: 'a1',
            label: '主账号',
            kind: 'browser',
            plan: 'Pro',
            preferred: this.preferred() === 'a1',
            status: 'ok',
            statusMessage: null,
            usage: {
              plan: 'Pro',
              error: null,
              windows: [
                {
                  name: '套餐积分',
                  amount: 320,
                  limit: 1000,
                  balance: null,
                  display: null,
                  runsOut: 120,
                  refused: false,
                  aside: false,
                },
              ],
            },
            checkedInToday: true,
            checkin: {
              day: '2026-12-13',
              outcome: 'done',
              credit: 10,
              streak: 3,
              message: null,
              at: 1_780_000_000_000,
            },
            restUntil: 0,
            restReason: null,
          },
          {
            id: 'a2',
            label: '备用 Key',
            kind: 'api_key',
            plan: null,
            preferred: this.preferred() === 'a2',
            status: 'error',
            statusMessage: '令牌已失效',
            usage: null,
            checkedInToday: false,
            checkin: null,
            restUntil: 0,
            restReason: null,
          },
        ],
      } as T
    }
    if (method === 'workbuddy.setPreferred') {
      this.preferred.set((params as { accountId: string }).accountId)
      this.actions.set(`preferred=${this.preferred()}`)
      return {} as T
    }
    if (method === 'workbuddy.startBrowserLogin') {
      return {
        loginId: 'l1',
        url: 'https://workbuddy.example/oauth',
        instructions: '在浏览器里完成授权后回到这里。',
      } as T
    }
    if (method === 'workbuddy.checkin' || method === 'workbuddy.refreshUsage' || method === 'workbuddy.removeAccount') {
      this.actions.set(method)
      return {} as T
    }
    if (
      method === 'workbuddy.setEnabled' ||
      method === 'workbuddy.setAutoCheckin' ||
      method === 'workbuddy.repairProvider'
    ) {
      this.actions.set(method)
      return {} as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

const core = new FixtureCore()
const session = new WorkBuddySession(core)

function WorkBuddyApp() {
  effect(() => () => session.dispose())
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 800, height: 900 }} restoreBounds={false}>
      <View style={{ width: 800, height: 900, flexDirection: 'column' }}>
        <View style={{ height: 32, flexDirection: 'row', gap: 8, paddingHorizontal: 8, alignItems: 'center' }}>
          <Text testID="fixture-actions" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.actions()}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <WorkBuddyPage session={session} />
        </View>
      </View>
    </Window>
  )
}

mount(WorkBuddyApp)
