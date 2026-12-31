import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { workspacesContract } from '@poietica/domain-workspace/contract'
import type { AppError } from '@poietica/foundation'
import type { EngineToolContext, EngineToolSpec } from '@poietica/runtime/contract'
import { dataLayout } from '@poietica/runtime/layout'
import { tempDir } from '@poietica/testing/core'
import { conversationContract } from '../../../contract/conversation'
import type { AttachmentsService, DescribedAttachment } from '../../../services/attachments'
import { registerImageTool } from '../image-tool'
import { harness } from './helpers'

const SHA = 'a'.repeat(64)
const PREVIEW_URL = `file:///C:/Users/poietica/attachments/aa/${SHA}`

function pngBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12, 'ascii')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

function jpegBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(12)
  bytes.set([0xff, 0xd8, 0xff, 0xc0], 0)
  bytes.writeUInt16BE(17, 4)
  bytes[6] = 8
  bytes.writeUInt16BE(height, 7)
  bytes.writeUInt16BE(width, 9)
  return bytes
}

function bmpBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(26)
  bytes[0] = 0x42
  bytes[1] = 0x4d
  bytes.writeInt32LE(width, 18)
  bytes.writeInt32LE(height, 22)
  return bytes
}

interface Rig {
  readonly tool: EngineToolSpec
  readonly imported: string[][]
  readonly retained: { ids: readonly string[]; owner: string }[]
}

function rig(importPaths?: AttachmentsService['importPaths']): Rig {
  const specs: EngineToolSpec[] = []
  const imported: string[][] = []
  const retained: { ids: readonly string[]; owner: string }[] = []
  const attachments: AttachmentsService = {
    importPaths:
      importPaths ??
      (async (paths) => {
        imported.push([...paths])
        return paths.map((p): DescribedAttachment => ({
          id: 'att-1',
          sha256: SHA,
          name: p.split(/[\\/]/).at(-1) ?? p,
          mime: 'image/png',
          kind: 'image',
          size: 24,
          previewUrl: PREVIEW_URL,
        }))
      }),
    resolve: () => [],
    describe: () => [],
    retain: (ids, owner) => {
      retained.push({ ids, owner })
    },
    releaseOwner: () => undefined,
    copyOwner: () => undefined,
  }
  registerImageTool({
    tools: {
      register: (spec) => specs.push(spec),
      registerDynamic: (spec) => {
        specs.push(spec)
        return { dispose: () => undefined }
      },
    },
    attachments,
  })
  const tool = specs[0]
  if (tool === undefined) throw new Error('show_image 没有注册')
  return { tool, imported, retained }
}

function ctxOf(cwd: string): EngineToolContext {
  return { cwd, signal: new AbortController().signal, sessionKey: 'thread-1' }
}

async function errorOf(promise: Promise<unknown>): Promise<AppError | null> {
  return await promise.then(
    () => null,
    (error: unknown) => error as AppError,
  )
}

describe('show_image', () => {
  test('I2 相对路径按工作目录解析，导入后挂到这条对话名下，结果带结构化图片元数据', async () => {
    const dir = await tempDir('show-image-')
    writeFileSync(path.join(dir.path, 'chart.png'), pngBytes(16, 8))
    const { tool, imported, retained } = rig()
    const result = await tool.execute({ path: 'chart.png', caption: '  图表  ' }, ctxOf(dir.path))
    expect(imported).toEqual([[path.join(dir.path, 'chart.png')]])
    expect(retained).toEqual([{ ids: ['att-1'], owner: 'conversation:thread:thread-1' }])
    expect(result.isError).toBeUndefined()
    expect(result.text).toContain('chart.png')
    expect(result.text).not.toContain('![')
    expect(result.text).not.toContain('file://')
    expect(result.details).toEqual({
      kind: 'image',
      attachmentId: 'att-1',
      sha256: SHA,
      name: 'chart.png',
      mime: 'image/png',
      size: 24,
      width: 16,
      height: 8,
      caption: '图表',
    })
    await dir.dispose()
  })

  test('按内容识别图片：扩展名写错的 JPEG 照常接受并按实际尺寸记录', async () => {
    const dir = await tempDir('show-image-')
    writeFileSync(path.join(dir.path, 'photo.png'), jpegBytes(48, 32))
    const { tool } = rig(async (paths) => [
      {
        id: 'att-jpeg',
        sha256: SHA,
        name: paths[0]?.split(/[\\/]/).at(-1) ?? '',
        mime: 'image/jpeg',
        kind: 'image',
        size: 12,
        previewUrl: PREVIEW_URL,
      },
    ])
    const result = await tool.execute({ path: 'photo.png' }, ctxOf(dir.path))
    expect(result.details).toEqual({
      kind: 'image',
      attachmentId: 'att-jpeg',
      sha256: SHA,
      name: 'photo.png',
      mime: 'image/jpeg',
      size: 12,
      width: 48,
      height: 32,
    })
    await dir.dispose()
  })

  test('I4 内容不是可显示图片（假 PNG、TIFF、无扩展名、BMP）：抛 invalid_params，既不导入也不挂引用', async () => {
    const dir = await tempDir('show-image-')
    writeFileSync(path.join(dir.path, 'fake.png'), 'not an image')
    writeFileSync(path.join(dir.path, 'scan.TIFF'), Buffer.from([0x49, 0x49, 0x2a, 0x00]))
    writeFileSync(path.join(dir.path, 'README'), 'text')
    writeFileSync(path.join(dir.path, 'shot.bmp'), bmpBytes(8, 8))
    const { tool, imported, retained } = rig()
    const ctx = ctxOf(dir.path)

    const fake = await errorOf(tool.execute({ path: 'fake.png' }, ctx))
    expect(fake?.code).toBe('kernel.invalid_params')
    expect(fake?.message).toContain('.png')

    const tiff = await errorOf(tool.execute({ path: 'scan.TIFF' }, ctx))
    expect(tiff?.code).toBe('kernel.invalid_params')
    expect(tiff?.message).toContain('.tiff')

    const bare = await errorOf(tool.execute({ path: 'README' }, ctx))
    expect(bare?.message).toContain('无扩展名')

    const bmp = await errorOf(tool.execute({ path: 'shot.bmp' }, ctx))
    expect(bmp?.code).toBe('kernel.invalid_params')
    expect(bmp?.message).toContain('image/bmp')

    expect(imported).toEqual([])
    expect(retained).toEqual([])
    await dir.dispose()
  })

  test('I7 相对路径不许爬出工作目录，绝对路径照收；不存在的文件报 attachments.unreadable', async () => {
    const dir = await tempDir('show-image-')
    const other = await tempDir('show-image-abs-')
    const outside = path.join(other.path, 'outside.png')
    writeFileSync(outside, pngBytes(4, 4))
    const { tool, imported, retained } = rig()
    const ctx = ctxOf(dir.path)

    const escaped = await errorOf(tool.execute({ path: '../outside.png' }, ctx))
    expect(escaped?.code).toBe('kernel.invalid_params')
    expect(escaped?.message).toContain('越出')
    expect(imported).toEqual([])
    expect(retained).toEqual([])

    const missing = await errorOf(tool.execute({ path: 'missing.png' }, ctx))
    expect(missing?.code).toBe('attachments.unreadable')

    const result = await tool.execute({ path: outside }, ctx)
    expect(result.details).toMatchObject({ kind: 'image', name: 'outside.png' })
    expect(imported).toEqual([[outside]])
    await dir.dispose()
    await other.dispose()
  })
})

describe('show_image 经真内核', () => {
  test('M0 模块启动时把 show-image 内置技能写入数据根', async () => {
    const { h } = await harness({ script: () => [{ kind: 'text', text: '好' }] })
    const skillDir = path.join(dataLayout(h.dataRoot).ompBuiltinSkillsDir, 'show-image')
    expect(existsSync(path.join(skillDir, 'SKILL.md'))).toBe(true)
    await h.dispose()
  })

  test('M1 agent 调 show_image：文件进附件库，交回确认文本而不是本地 file URL', async () => {
    const dir = await tempDir('show-image-')
    const png = pngBytes(16, 8)
    writeFileSync(path.join(dir.path, 'shot.png'), png)
    const { h, engine } = await harness({
      script: () => [{ kind: 'tool', name: 'show_image', args: { path: 'shot.png' }, result: '' }],
    })
    const ws = await h.client(workspacesContract).call('workspaces.add', { path: dir.path })
    const api = h.client(conversationContract)
    const thread = await api.call('threads.create', { workspaceId: ws.id })
    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'T1',
      text: '发一张图给我',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    for (let i = 0; i < 200 && !engine.toolCalls.some((c) => c.name === 'show_image'); i++) {
      await h.clock.advanceAsync(20)
      await Bun.sleep(5)
    }
    const call = engine.toolCalls.find((c) => c.name === 'show_image')
    const sha = createHash('sha256').update(png).digest('hex')
    const stored = path.join(dataLayout(h.dataRoot).attachmentsDir, sha.slice(0, 2), sha)
    expect(call?.sessionKey).toBe(thread.id)
    expect(call?.result).toContain('shot.png')
    expect(call?.result).not.toContain('![')
    expect(call?.result).not.toContain(pathToFileURL(stored).href)
    expect(existsSync(stored)).toBe(true)
    await h.dispose()
    await dir.dispose()
  })
})
