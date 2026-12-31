import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { noopLogger } from '@poietica/foundation'
import type { EngineSessionEvent } from '@poietica/runtime/contract'
import type { DataLayout } from '@poietica/runtime/layout'
import { createOmpEngineForTest } from '../testing'
import { testLayout } from './omp-home'

const NAME = 'poietica-builtin-probe'
const BODY = '内置技能正文标记：poietica-probe-ok'

describe('内置技能', () => {
  const skillDir = path.join(testLayout.ompBuiltinSkillsDir, NAME)
  afterEach(() => rmSync(skillDir, { recursive: true, force: true }))

  test('会话发现内置目录里的技能，并能按 skill:// 读到正文', async () => {
    mkdirSync(skillDir, { recursive: true })
    writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      `---\nname: ${NAME}\ndescription: probe builtin skill\n---\n\n${BODY}\n`,
      'utf8',
    )
    const handle = await createOmpEngineForTest({ layout: testLayout as DataLayout, logger: noopLogger, relayPort: 0 })
    try {
      await handle.engine.freezeTools()
      const cwd = await mkdtemp(path.join(tmpdir(), 'poietica-builtin-'))
      const session = await handle.engine.openSession({
        key: 'builtin',
        cwd,
        sessionFile: null,
        posture: 'full-access',
        model: null,
        thinking: null,
      })
      const events: EngineSessionEvent[] = []
      session.subscribe((event) => events.push(event))
      handle.script([
        [
          { kind: 'tool', name: 'read', args: { path: `skill://${NAME}` }, result: '' },
          { kind: 'text', text: '读完了' },
        ],
      ])
      await session.submit({ text: '读内置技能', images: [], files: [], skills: [], deliverAs: 'turn' })
      const deadline = Date.now() + 10_000
      while (!events.some((event) => event.type === 'state' && event.state === 'idle')) {
        if (Date.now() > deadline) throw new Error('等不到这一轮收尾')
        await Bun.sleep(10)
      }
      const page = await session.page('main', null)
      expect(JSON.stringify(page)).toContain(BODY)
      const listed = await handle.engine.skills.list(null)
      expect(listed.find((skill) => skill.id === NAME)?.source).toBe('builtin')
      await session.dispose()
    } finally {
      await handle.engine.dispose()
    }
  }, 60_000)
})
