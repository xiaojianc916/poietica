import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import '@oh-my-pi/pi-coding-agent/config/all-settings'
import { noopLogger } from '@poietica/foundation'
import type { DataLayout } from '@poietica/runtime-layout'
import { runEngineConformance } from '@poietica/runtime-protocol-testkit'
import { testLayout } from './omp-home'

runEngineConformance('OmpEngine', async () => {
  const { createOmpEngineForTest } = await import('../testing')
  const cwd = await mkdtemp(path.join(tmpdir(), 'poietica-omp-conformance-'))
  const handle = await createOmpEngineForTest({ layout: testLayout as DataLayout, logger: noopLogger, relayPort: 0 })
  return {
    engine: handle.engine,
    cwd,
    script: (turns) => handle.script(turns),
    dispose: async () => {
      await handle.engine.dispose()
    },
  }
})
