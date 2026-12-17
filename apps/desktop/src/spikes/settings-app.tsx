import { ArchivedPage, ArchivedSession } from '@poietica/feature-conversation/ui-nsh/archived'
import { AboutPage } from '@poietica/feature-platform/ui-nsh/about'
import { StoragePage, StorageSession } from '@poietica/feature-platform/ui-nsh/storage'
import { PolicyGrantsPage, PolicyGrantsSession } from '@poietica/feature-policy/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 设置四页夹具：授权管理 / 已归档 / 存储 / 关于，各用一份固定数据，不走 Core。
 */

const GRANTS = [
  { id: 'g1', sessionKey: 'abcdef0123456789', toolName: 'bash', createdAt: 1, expiresAt: 1_800_000_000_000 },
  { id: 'g2', sessionKey: 'fedcba9876543210', toolName: 'write', createdAt: 1, expiresAt: 1_800_000_000_000 },
]

const ARCHIVED = [
  { id: 't1', title: '入口页排版与项目引用', workspaceId: 'w1', updatedAt: 1_780_000_000_000 },
  { id: 't2', title: '时间线封条修正', workspaceId: 'w1', updatedAt: 1_780_100_000_000 },
]

class FixtureCore {
  revoked = false
  emptyStorage = false
  archivedRows = ARCHIVED
  readonly cleared = signal('')

  async request<T>(method: string, params?: unknown): Promise<T> {
    switch (method) {
      case 'policy.grants.list':
        return { grants: this.revoked ? GRANTS.slice(1) : GRANTS } as T
      case 'policy.grants.revoke':
        this.revoked = true
        return { revoked: true } as T
      case 'threads.list':
        return { threads: this.archivedRows.map((row) => ({ ...row, archived: true })) } as T
      case 'threads.setArchived':
        this.archivedRows = this.archivedRows.filter((row) => row.id !== (params as { threadId: string }).threadId)
        return { ...ARCHIVED[0], archived: false } as T
      case 'threads.delete':
        this.archivedRows = this.archivedRows.filter((row) => row.id !== (params as { threadId: string }).threadId)
        return {} as T
      case 'storage.usage':
        if (this.emptyStorage) {
          return {
            measuredAt: 1_780_000_000_000,
            entries: [
              { id: 'conversations', label: '聊天', bytes: 0, cleanable: 'none' },
              { id: 'logs', label: '日志', bytes: 0, cleanable: 'safe' },
            ],
          } as T
        }
        return {
          measuredAt: 1_780_000_000_000,
          entries: [
            { id: 'conversations', label: '聊天', bytes: 12 * 1024 * 1024, cleanable: 'none' },
            { id: 'database', label: 'Agent 数据', bytes: 4 * 1024 * 1024, cleanable: 'none' },
            { id: 'omp-other', label: 'Agent 数据', bytes: 2 * 1024 * 1024, cleanable: 'none' },
            { id: 'logs', label: '日志', bytes: 1024 * 1024, cleanable: 'safe' },
            { id: 'kernel-cache', label: '浏览器缓存', bytes: 512 * 1024, cleanable: 'safe' },
            { id: 'tools', label: '内置工具', bytes: 0, cleanable: 'none' },
          ],
        } as T
      case 'storage.clear':
        this.cleared.set((params as { target: string }).target)
        return { freedBytes: 1024 } as T
      case 'storage.openDataFolder':
        return {} as T
      case 'diagnostics.core':
        return {
          coreVersion: '0.6.1',
          engineVersion: '18.16.0',
          dataRoot: 'C:\\data',
          ompRoot: 'C:\\data\\omp',
          dirs: {},
          dataMode: { mode: 'readWrite' },
        } as T
      default:
        throw new Error(`fixture core: ${method}`)
    }
  }
}

type Page = 'grants' | 'archived' | 'storage' | 'about'

function SettingsApp() {
  const core = new FixtureCore()
  const page = signal<Page>('grants')
  const autoCheck = signal(true)
  const archived = new ArchivedSession(core)
  const grants = new PolicyGrantsSession(core)
  const storage = new StorageSession(core)
  effect(() => () => {
    archived.dispose()
    grants.dispose()
    storage.dispose()
  })
  const names = new Map([['w1', 'poietica']])

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 800, height: 900 }} restoreBounds={false}>
      <View style={{ width: 800, height: 900, flexDirection: 'column' }}>
        <View style={{ height: 32, flexDirection: 'row', gap: 8, paddingHorizontal: 8, alignItems: 'center' }}>
          <Tab testID="fixture-grants" label="授权管理" onPress={() => page.set('grants')} />
          <Tab testID="fixture-archived" label="已归档" onPress={() => page.set('archived')} />
          <Tab testID="fixture-storage" label="存储" onPress={() => page.set('storage')} />
          <Tab testID="fixture-about" label="关于" onPress={() => page.set('about')} />
          <Tab
            testID="fixture-storage-empty"
            label="空存储"
            onPress={() => {
              core.emptyStorage = !core.emptyStorage
            }}
          />
          <Text testID="fixture-cleared" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.cleared()}
          </Text>
          <Text testID="fixture-auto-check" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {autoCheck() ? 'auto-check-on' : 'auto-check-off'}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          {page() === 'grants' ? (
            <PolicyGrantsPage session={grants} />
          ) : page() === 'archived' ? (
            <ArchivedPage session={archived} workspaceNames={names} />
          ) : page() === 'storage' ? (
            <StoragePage session={storage} />
          ) : (
            <AboutPage
              core={core}
              coreState="ready"
              coreAttempt={0}
              dataRoot="C:\\data"
              updates={{
                autoCheck: () => autoCheck(),
                onAutoCheckChange: (checked) => autoCheck.set(checked),
              }}
            />
          )}
        </View>
      </View>
    </Window>
  )
}

function Tab(props: { testID: string; label: string; onPress: () => void }) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{
        height: 24,
        paddingHorizontal: 8,
        justifyContent: 'center',
        borderRadius: 6,
        backgroundColor: '#eeeeee',
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16 }}>{props.label}</Text>
    </View>
  )
}

mount(SettingsApp)
