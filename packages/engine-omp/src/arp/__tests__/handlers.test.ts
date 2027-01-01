import { describe, expect, test } from 'bun:test'
import { SystemErrorCode } from '@poietica/foundation'
import { arpMethods } from '@poietica/runtime/contract'
import { tempDir } from '@poietica/testing/core'
import { createFakeEngine } from '@poietica/testing/runtime'
import { createArpHandlers } from '../handlers'

describe('omp ARP handlers', () => {
  test('session.open / page / close 走真实 AgentEngine 端口', async () => {
    const engine = createFakeEngine()
    engine.freezeTools()
    const events: unknown[] = []
    const arp = createArpHandlers({ engine, callCore: async () => ({}), emit: (p) => events.push(p) })
    const dir = await tempDir('omp-arp-')
    try {
      const opened = (await arp.handlers[arpMethods.sessionOpen]!({
        key: 'thread-1',
        cwd: dir.path,
        sessionFile: null,
        posture: 'auto-edit',
        model: null,
        thinking: null,
      })) as { sessionId: string; sessionFile: string }
      expect(opened.sessionId).toBeString()
      expect(opened.sessionFile).toBeString()

      const page = (await arp.handlers[arpMethods.sessionPage]!({
        key: 'thread-1',
        agentId: 'main',
        beforeTurnId: null,
      })) as { items: unknown[] }
      expect(page.items).toEqual([])

      await arp.handlers[arpMethods.sessionClose]!({ key: 'thread-1' })
      expect(events).toEqual([])
    } finally {
      await arp.dispose()
      await dir.dispose()
    }
  })

  test('engineCall 保留 null：Python 解释器没设置时不能折成空对象', async () => {
    const engine = createFakeEngine()
    const arp = createArpHandlers({ engine, callCore: async () => ({}), emit: () => undefined })
    try {
      const call = async (method: string, args: readonly unknown[]): Promise<unknown> =>
        await arp.handlers[arpMethods.engineCall]!({ method, args })

      expect(await call('settings.getPythonInterpreter', [])).toBeNull()

      await engine.settings.setPythonInterpreter('C:\\Python315\\python.exe')
      expect(await call('settings.getPythonInterpreter', [])).toBe('C:\\Python315\\python.exe')

      expect(await call('settings.setPythonInterpreter', ['C:\\Python315\\python.exe'])).toEqual({})
    } finally {
      await arp.dispose()
    }
  })

  test('engine.call 只接受固定方法，拒绝旧 path 与未知方法', async () => {
    const engine = createFakeEngine()
    const arp = createArpHandlers({ engine, callCore: async () => ({}), emit: () => undefined })
    try {
      await expect(arp.handlers[arpMethods.engineCall]!({ path: ['freezeTools'], args: [] })).rejects.toMatchObject({
        code: SystemErrorCode.invalidParams,
      })
      await expect(
        arp.handlers[arpMethods.engineCall]!({ method: 'settings.constructor', args: [] }),
      ).rejects.toMatchObject({ code: SystemErrorCode.invalidParams })
    } finally {
      await arp.dispose()
    }
  })

  test('engine.call 校验参数与结果', async () => {
    const engine = createFakeEngine()
    const arp = createArpHandlers({ engine, callCore: async () => ({}), emit: () => undefined })
    try {
      await expect(
        arp.handlers[arpMethods.engineCall]!({ method: 'settings.getPythonInterpreter', args: ['extra'] }),
      ).rejects.toMatchObject({ code: SystemErrorCode.invalidParams })
      const settings = engine.settings as { getPythonInterpreter: () => Promise<unknown> }
      settings.getPythonInterpreter = async () => 123
      await expect(
        arp.handlers[arpMethods.engineCall]!({ method: 'settings.getPythonInterpreter', args: [] }),
      ).rejects.toMatchObject({ code: SystemErrorCode.internal })
    } finally {
      await arp.dispose()
    }
  })

  test('session.call 只接受固定方法并校验参数', async () => {
    const engine = createFakeEngine()
    engine.freezeTools()
    const arp = createArpHandlers({ engine, callCore: async () => ({}), emit: () => undefined })
    const dir = await tempDir('omp-arp-call-')
    try {
      await arp.handlers[arpMethods.sessionOpen]!({
        key: 'thread-1',
        cwd: dir.path,
        sessionFile: null,
        posture: 'auto-edit',
        model: null,
        thinking: null,
      })
      await expect(
        arp.handlers[arpMethods.sessionCall]!({ key: 'thread-1', method: 'dispose', args: [] }),
      ).rejects.toMatchObject({ code: SystemErrorCode.invalidParams })
      await expect(
        arp.handlers[arpMethods.sessionCall]!({ key: 'thread-1', method: 'withdraw', args: [42] }),
      ).rejects.toMatchObject({ code: SystemErrorCode.invalidParams })
    } finally {
      await arp.dispose()
      await dir.dispose()
    }
  })
})
