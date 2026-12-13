import { FilesDockPanel } from '@poietica/feature-files/ui-nsh/dock'
import { FilesSession } from '@poietica/feature-files/ui-nsh/session'
import { FilesViewerPanel } from '@poietica/feature-files/ui-nsh/viewer'
import { effect, mount, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 文件坞夹具：一棵固定的树 + 一段固定的正文，不走 Core。
 * 两个格按 DOM 的结构并排：目录树（files.tree）与预览（files.viewer）。
 */

const ENTRIES: Record<string, readonly { name: string; path: string; kind: 'file' | 'directory'; ignored: boolean }[]> =
  {
    '': [
      { name: 'src', path: 'src', kind: 'directory', ignored: false },
      { name: 'README.md', path: 'README.md', kind: 'file', ignored: false },
    ],
    src: [{ name: 'main.ts', path: 'src/main.ts', kind: 'file', ignored: false }],
  }

class FixtureCore {
  async request<T>(method: string, params?: unknown): Promise<T> {
    const path = (params as { path?: string } | undefined)?.path ?? ''
    if (method === 'files.list') {
      return { path, entries: ENTRIES[path] ?? [], truncated: false } as T
    }
    if (method === 'files.read') {
      return {
        kind: 'text',
        path,
        text: `export const answer = 42 // ${path}`,
        truncated: false,
        size: 28,
      } as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

function FilesApp() {
  const session = new FilesSession(new FixtureCore(), 'w1')
  effect(() => {
    void session.start()
    return () => session.dispose()
  })
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 560, height: 800 }} restoreBounds={false}>
      <View style={{ width: 560, height: 800, flexDirection: 'row' }}>
        <View style={{ width: 280, height: 800 }}>
          <FilesDockPanel session={session} workspaceName="poietica" />
        </View>
        <View style={{ flex: 1, minWidth: 0, height: 800 }}>
          <FilesViewerPanel session={session} />
        </View>
      </View>
    </Window>
  )
}

mount(FilesApp)
