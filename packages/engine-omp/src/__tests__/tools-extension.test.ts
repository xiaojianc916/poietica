import { describe, expect, test } from 'bun:test'
import { noopLogger } from '@poietica/foundation'
import type { EngineToolSpec } from '@poietica/runtime-protocol'
import { z } from 'zod'
import { createToolsExtension } from '../tools-extension'

describe('工具结果图片桥接', () => {
  test('T1 产品工具交回 images 时追加 image 内容块，details 原样保留', async () => {
    let registered: Record<string, unknown> | undefined
    const spec: EngineToolSpec = {
      name: 'preview_demo',
      label: '预检演示',
      description: 'demo',
      parameters: z.object({}),
      approval: 'read',
      async execute() {
        return {
          text: 'ok',
          images: [{ data: 'AAAA', mimeType: 'image/png' }],
          details: { width: 480 },
        }
      },
    }
    createToolsExtension({
      specs: new Map([[spec.name, spec]]),
      sessionKey: 'thread-1',
      cwd: '/work',
      logger: noopLogger,
      register: (tool) => {
        registered = tool
      },
    })
    const execute = registered?.execute as
      ((id: string, params: unknown, signal?: AbortSignal) => Promise<Record<string, unknown>>) | undefined
    expect(execute).toBeDefined()
    const result = await execute?.('call-1', {})
    expect(result?.content).toEqual([
      { type: 'text', text: 'ok' },
      { type: 'image', data: 'AAAA', mimeType: 'image/png' },
    ])
    expect(result?.details).toEqual({ width: 480 })
  })
})
