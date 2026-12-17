import { CodeReviewPage, PrSession } from '@poietica/feature-review/ui-nsh/pr'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

const REPO = {
  owner: 'xiaojianc',
  name: 'poietica',
  fullName: 'xiaojianc/poietica',
  url: 'https://github.com/xiaojianc/poietica',
}

class FixtureCore {
  async request<T>(method: string, _params?: unknown): Promise<T> {
    if (method === 'github.access') return { token: 'test-token', repository: REPO } as T
    throw new Error(`fixture core: ${method}`)
  }
}

const core = new FixtureCore()
const session = new PrSession(core)
session.setWorkspace('w1')

function PrApp() {
  const sent = signal('')
  effect(() => () => session.dispose())
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1280, height: 800 }} restoreBounds={false}>
      <View style={{ flex: 1, flexDirection: 'column' }}>
        <View style={{ height: 28, flexDirection: 'row', gap: 8, paddingHorizontal: 8, alignItems: 'center' }}>
          <Text testID="fixture-sent" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {sent()}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <CodeReviewPage
            session={session}
            onSendToAgent={(text) => sent.set(text.replace(/\n/gu, ' '))}
            onOpenExternal={() => undefined}
          />
        </View>
      </View>
    </Window>
  )
}

mount(PrApp)
