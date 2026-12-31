import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import { type Logger, noopLogger } from '@poietica/foundation'
import type { EngineSession, EngineSessionEvent, OpenSessionSpec } from '@poietica/runtime/contract'
import type { AgentEvent } from '@poietica/runtime/model'
import { wrapOmpSession } from '../../../session/omp-session-adapter'
import { hashMediaRef } from '../../media'

export interface DeliveredCall {
  readonly how: 'prompt' | 'customMessage' | 'steer' | 'followUp'
  readonly text: string
}

export interface FakeSession {
  readonly session: EngineSession
  feed(event: Record<string, unknown>): void
  /**
   * 模拟 omp 的自动总结标题落地（omp 知识 #17）：写进会话名并通知一次。
   *
   * 真实那一侧是 `SessionManager.setSessionName(title, 'auto')`，它在写完标题槽后
   * 调 `onSessionNameChanged` 的回调 —— 而那个回调**不带名字**，所以这里必须把名字
   * 先写进 nameOf 再通知，才与 omp 的真实顺序一致。
   */
  setSessionName(title: string): void
  readonly calls: DeliveredCall[]
  listen(): void
  readonly events: EngineSessionEvent[]
  readonly transcriptReads: Record<string, unknown>[]
}

export interface FakeSessionOptions {
  readonly spec?: Partial<OpenSessionSpec>
  readonly deferSubscribe?: boolean
  readonly thinking?: string | null
  readonly thinkingLevels?: readonly string[]
  readonly skills?: readonly { readonly name: string }[]
  readonly logger?: Logger
  readonly messages?: readonly Record<string, unknown>[]
  readonly transcript?: Record<string, unknown>[]
}

const SKILL_DIR = path.join(tmpdir(), 'poietica-fixture-skill-review')
const SKILL_FILE = path.join(SKILL_DIR, 'SKILL.md')
if (!existsSync(SKILL_FILE)) {
  mkdirSync(SKILL_DIR, { recursive: true })
  writeFileSync(SKILL_FILE, '---\nname: review\ndescription: fixture skill\n---\n夹具技能的正文。\n')
}

const BASE_SPEC: OpenSessionSpec = {
  key: 'fake-omp',
  cwd: 'C:\\work',
  sessionFile: null,
  posture: 'ask',
  model: null,
  thinking: null,
}

export async function fakeOmpSession(o: FakeSessionOptions = {}): Promise<FakeSession> {
  const listeners: ((event: Record<string, unknown>) => void)[] = []
  let sessionName: string | undefined
  const nameListeners = new Set<() => void>()
  const calls: DeliveredCall[] = []
  const events: EngineSessionEvent[] = []
  const transcriptReads: Record<string, unknown>[] = []
  const transcript = o.transcript
  const session = {
    sessionId: 'session-1',
    sessionFile: 'session-1.jsonl',
    settings: Settings.isolated(),
    messages: o.messages ?? [],
    ...(transcript === undefined
      ? {}
      : {
          buildTranscriptSessionContext: (options: Record<string, unknown> = {}) => {
            transcriptReads.push(options)
            return { messages: transcript }
          },
        }),
    skills: (o.skills ?? []).map((skill) => ({ ...skill, filePath: SKILL_FILE, baseDir: SKILL_DIR })),
    sessionManager: {
      getArtifactsDir: () => null,
      getSessionId: () => 'session-1',
      getCwd: () => o.spec?.cwd ?? BASE_SPEC.cwd,
      getSessionName: () => sessionName,
      onSessionNameChanged: (cb: () => void): (() => void) => {
        nameListeners.add(cb)
        return () => nameListeners.delete(cb)
      },
    },
    subscribe(listener: (event: Record<string, unknown>) => void): () => void {
      listeners.push(listener)
      return () => undefined
    },
    prompt: async (text: string): Promise<boolean> => {
      calls.push({ how: 'prompt', text })
      return true
    },
    promptCustomMessage: async (message: Record<string, unknown>): Promise<boolean> => {
      calls.push({ how: 'customMessage', text: textOfContent(message.content) })
      return true
    },
    steer: async (text: string): Promise<void> => {
      calls.push({ how: 'steer', text })
    },
    followUp: async (text: string): Promise<void> => {
      calls.push({ how: 'followUp', text })
    },
    abort: async (): Promise<void> => undefined,
    dispose: async (): Promise<void> => undefined,
    setPromptDropped: (): void => undefined,
    setThinkingLevel: (): void => undefined,
    setSteeringMode: (): void => undefined,
    setFollowUpMode: (): void => undefined,
    getQueuedMessages: () => ({ steering: [], followUp: [] }),
    removeQueuedMessage: () => false,
    getContextUsage: () => undefined,
    getLastAssistantMessage: () => undefined,
    getAvailableThinkingLevels: () => o.thinkingLevels ?? [],
  }
  const engineSession = await wrapOmpSession({
    mediaRef: hashMediaRef,
    spec: { ...BASE_SPEC, ...o.spec },
    settings: session.settings,
    agentSession: session,
    setToolUIContext: () => undefined,
    mcpManager: null,
    tools: new Map(),
    logger: o.logger ?? noopLogger,
    subagentBus: null,
    initializeExtensions: async () => undefined,
    modelCatalog: () => null,
    model: null,
    thinking: o.thinking ?? null,
  })
  const listen = (): void => {
    engineSession.subscribe((event) => events.push(event))
  }
  if (o.deferSubscribe !== true) listen()
  return {
    session: engineSession,
    listen,
    setSessionName(title) {
      sessionName = title
      for (const cb of [...nameListeners]) cb()
    },
    feed: (event) => {
      for (const listener of listeners) listener(event)
    },
    calls,
    events,
    transcriptReads,
  }
}

export function eventsOf(events: readonly EngineSessionEvent[]): readonly AgentEvent[] {
  return events.flatMap((event) => (event.type === 'timeline' ? event.events : []))
}

function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((block) => {
      const entry = block as { readonly type?: unknown; readonly text?: unknown }
      return entry.type === 'text' && typeof entry.text === 'string' ? [entry.text] : []
    })
    .join('\n')
}
