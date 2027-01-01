import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { ArpEngine } from '@poietica/runtime/manager'
import { createTestLogger, tempDir } from '@poietica/testing/core'

describe('ArpEngine 显式方法调用', () => {
  test('engine 与 session 方法经固定分派表往返并校验结果', async () => {
    const worker = path.join(import.meta.dir, 'fixtures', 'engine-worker.ts')
    const engine = await ArpEngine.connect({
      launch: { command: process.execPath, args: [worker] },
      logger: createTestLogger(),
    })
    const dir = await tempDir('omp-arp-manager-')
    try {
      expect(await engine.settings.getPythonInterpreter()).toBeNull()
      await engine.settings.setPythonInterpreter('C:\\Python315\\python.exe')
      expect(await engine.settings.getPythonInterpreter()).toBe('C:\\Python315\\python.exe')

      const session = await engine.openSession({
        key: 'arp-manager',
        cwd: dir.path,
        sessionFile: null,
        posture: 'auto-edit',
        model: null,
        thinking: null,
      })
      expect(await session.commands()).toEqual(expect.any(Array))
      const controls = await session.setThinking('high')
      expect(controls.thinking.current).toBe('high')
      expect(session.controls().thinking.current).toBe('high')
      await session.dispose()
    } finally {
      await engine.dispose()
      await dir.dispose()
    }
  })
})
