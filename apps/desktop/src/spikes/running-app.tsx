import { ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 运行态夹具：同一份转录，但会话停在「在跑」—— 测「深度求索中」那一行（原版 running-status）。
 * 不连 Core：快照直接由夹具给，running / startedAt 由计时器在快照到达后置上。
 */

const SNAPSHOT = {
  epoch: 1,
  seq: 0,
  page: {
    items: [
      {
        kind: 'turn',
        turnId: 'turn-1',
        ordinal: 1,
        state: 'completed',
        origin: { kind: 'user' },
        prompt: '解释一下你的能力。',
        steps: [
          {
            stepId: 'step-1',
            state: 'completed',
            frames: [{ kind: 'text', frameId: 'text-1', role: 'assistant', text: '你好，有什么需要处理的？' }],
          },
        ],
      },
    ],
    interactions: [],
    hasMoreOlder: false,
  },
  submissions: [],
} as const

class FixtureCore {
  on(): () => void {
    return () => undefined
  }

  async request(method: string): Promise<unknown> {
    if (method === 'timeline.subscribe') return SNAPSHOT
    if (method === 'timeline.unsubscribe' || method === 'turns.cancel') return {}
    throw new Error(`fixture core: ${method}`)
  }
}

function RunningFixtureApp() {
  const session = new ThreadSession(new FixtureCore() as unknown as CoreClient, 'fixture-thread')

  effect(() => {
    void session.start()
    return () => session.dispose()
  })

  /* 快照到达后再置为在跑：startedAt 给一秒多前，那一行会报「用时 1秒」。 */
  effect(() => {
    const timer = setTimeout(() => {
      session.running.set(true)
      session.startedAt.set(Date.now() - 1200)
    }, 600)
    return () => clearTimeout(timer)
  })

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1280, height: 800 }} restoreBounds={false}>
      <ThreadView session={session} title="运行态" workspaceName="poietica" error={null} />
    </Window>
  )
}

mount(RunningFixtureApp)
