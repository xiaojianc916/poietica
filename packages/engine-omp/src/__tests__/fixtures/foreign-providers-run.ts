import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { dataLayout } from '@poietica/runtime-layout'
import { prepareIsolation } from '../../bootstrap/isolation-env'
import { captureLaunchEnv } from '../../bootstrap/launch-env'

const launch = captureLaunchEnv()
const root = process.env.POIETICA_TEST_ROOT!
const layout = dataLayout(root)
prepareIsolation(layout)
await import('@oh-my-pi/pi-utils')
await launch.scrubInjected()

const cwd = await mkdtemp(path.join(tmpdir(), 'poietica-foreign-work-'))
const { createOmpEngineForTest } = await import('../../testing')
const handle = await createOmpEngineForTest({ layout, relayPort: 0 })

const foreign = async (): Promise<string[]> => {
  const all = await handle.engine.skills.list(null)
  return all.map((s) => `${s.id}:${s.source}:${s.path}`)
}

const before = await foreign()
await handle.engine.freezeTools()
const session = await handle.engine.openSession({
  key: 'foreign',
  cwd,
  sessionFile: null,
  posture: 'ask',
  model: null,
  thinking: null,
})
const after = await foreign()
await session.dispose()
await handle.engine.dispose()

process.stdout.write(`${JSON.stringify({ before, after })}\n`)
process.exit(0)
