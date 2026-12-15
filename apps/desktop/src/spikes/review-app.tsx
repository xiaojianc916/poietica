import { ReviewDockPanel } from '@poietica/feature-review/ui-nsh/dock'
import { ReviewSession } from '@poietica/feature-review/ui-nsh/session'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 审查坞夹具：一处固定改动 + 一份固定补丁，不走 Core。
 */

const PATCH = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
-const a = 1
+const a = 2
 export const b = 3
`

class FixtureCore {
  async request<T>(method: string): Promise<T> {
    if (method === 'git.review') {
      return {
        files: [{ path: 'src/a.ts', oldPath: null, change: 'modified', additions: 1, deletions: 1, binary: false }],
      } as T
    }
    if (method === 'git.status') {
      return {
        isRepo: true,
        branch: 'main',
        detachedAt: null,
        upstream: null,
        ahead: 0,
        behind: 0,
        upstreamStat: null,
        staged: [],
        unstaged: [],
      } as T
    }
    if (method === 'git.filePatch') return { patch: PATCH } as T
    if (method === 'git.stage' || method === 'git.unstage') return {} as T
    throw new Error(`fixture core: ${method}`)
  }
}

function ReviewApp() {
  const session = new ReviewSession(new FixtureCore(), 'w1')
  const commitRequest = signal(0)
  effect(() => {
    void session.start()
    return () => session.dispose()
  })
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 560, height: 800 }} restoreBounds={false}>
      <View style={{ width: 560, height: 800 }}>
        <View
          testID="review-request-commit"
          role="button"
          onPress={() => commitRequest.update((value) => value + 1)}
          style={{ height: 24, width: 120, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>触发提交改动命令</Text>
        </View>
        <ReviewDockPanel session={session} workspaceName="poietica" commitRequest={() => commitRequest()} />
      </View>
    </Window>
  )
}

mount(ReviewApp)
