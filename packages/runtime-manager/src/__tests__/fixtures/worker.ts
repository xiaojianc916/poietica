import { existsSync, rmSync } from 'node:fs'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { createStdioTransport } from '@poietica/rpc/stdio'
import { createRuntimeKernel } from '@poietica/runtime-kernel'
import { createTestLogger } from '@poietica/testing/core'

const FIXTURE_CONTROLS = {
  model: { current: null, choices: [] },
  thinking: { current: null, choices: [] },
  posture: 'ask' as const,
  planMode: false,
  goal: null,
  available: { plan: true, goal: true },
  context: null,
}

createRuntimeKernel({
  transport: createStdioTransport({
    input: process.stdin,
    writeFrame: (frame) => process.stdout.write(frame),
    onStray: () => undefined,
  }),
  logger: createTestLogger(),
  info: { runtimeVersion: 'test', engineVersion: 'fake' },
  handlers: {
    'session.ping': () => ({ ok: true }),
    'session.open': (params) => ({
      sessionId: 'fixture-session',
      sessionFile: (params as { sessionFile?: string }).sessionFile ?? 'fixture.jsonl',
    }),
    'session.snapshot': () => ({
      state: 'idle',
      busy: false,
      queue: { items: [], modes: { steer: 'all', followUp: 'all' } },
      controls: FIXTURE_CONTROLS,
      interactions: [],
    }),
    'session.call': (params) => {
      const input = params as { method: string }
      if (input.method === 'setPosture') {
        throw new AppError(SystemErrorCode.invalidParams, '运行时拒绝改姿态')
      }
      if (input.method === 'setThinking') {
        return {
          controls: {
            ...FIXTURE_CONTROLS,
            thinking: { current: 'high', choices: [{ id: 'high', label: 'high' }] },
          },
        }
      }
      return {}
    },
  },
})

if (process.env.RUNTIME_FIXTURE_EXIT_MS !== undefined) {
  setTimeout(() => process.exit(7), Number(process.env.RUNTIME_FIXTURE_EXIT_MS))
}

const exitOnce = process.env.RUNTIME_FIXTURE_EXIT_ONCE
if (exitOnce !== undefined && existsSync(exitOnce)) {
  rmSync(exitOnce, { force: true })
  setTimeout(() => process.exit(8), 100)
}

const hang = Number(process.env.RUNTIME_FIXTURE_HANG_MS ?? '0')
if (hang > 0) {
  setTimeout(() => {
    const end = Date.now() + hang
    while (Date.now() < end) {}
  }, 200)
}
