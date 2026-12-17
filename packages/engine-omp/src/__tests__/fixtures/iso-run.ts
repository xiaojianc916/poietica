import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { dataLayout } from '@poietica/runtime-layout'
import { prepareIsolation } from '../../bootstrap/isolation-env'
import { captureLaunchEnv } from '../../bootstrap/launch-env'
import { runIsolationSelfCheck } from '../../bootstrap/self-check'

const launch = captureLaunchEnv()
const root = process.env.POIETICA_TEST_ROOT!
const layout = dataLayout(root)
prepareIsolation(layout)
await import('@oh-my-pi/pi-utils')
const scrubbed = await launch.scrubInjected()
const check = await runIsolationSelfCheck(layout)
if (!check.ok) {
  process.stderr.write(`隔离自检失败：${check.violations.join('; ')}\n`)
  process.exit(3)
}
const cwd = await mkdtemp(path.join(tmpdir(), 'poietica-iso5-work-'))
const { createOmpEngineForTest } = await import('../../testing')
const handle = await createOmpEngineForTest({ layout, relayPort: 0 })
handle.engine.freezeTools()
handle.script([[{ kind: 'text', text: '你好' }]])
const session = await handle.engine.openSession({
  key: 'iso5',
  cwd,
  sessionFile: null,
  posture: 'ask',
  model: null,
  thinking: null,
})
await session.submit({ text: '在吗', images: [], files: [], skills: [], deliverAs: 'turn' })
await new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, 8000)
  session.subscribe((event) => {
    if (event.type === 'state' && event.state === 'idle') {
      clearTimeout(timer)
      resolve()
    }
  })
})
await handle.engine.models.providers()
await handle.engine.skills.list(null)
await handle.engine.dispose()
process.stdout.write(`${JSON.stringify({ ok: true, scrubbed: scrubbed.length })}\n`)
process.exit(0)
