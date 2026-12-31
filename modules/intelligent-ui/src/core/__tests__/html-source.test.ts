import { describe, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { AppError } from '@poietica/foundation'
import type { EngineToolContext, EngineToolSpec } from '@poietica/runtime/contract'
import { tempDir } from '@poietica/testing/core'
import { resolveViewSource } from '../html-source'
import { registerIntelligentUiTools } from '../tool'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

function toolSpecs(): readonly EngineToolSpec[] {
  const specs: EngineToolSpec[] = []
  registerIntelligentUiTools({
    tools: {
      register: (spec) => specs.push(spec),
      registerDynamic: (spec) => {
        specs.push(spec)
        return { dispose: () => undefined }
      },
    },
    look: async () => ({ css: ':root{--color-background:#181818;--color-text:#fff}', theme: 'dark' }),
  })
  return specs
}

function tool(name: string): EngineToolSpec {
  const found = toolSpecs().find((spec) => spec.name === name)
  if (found === undefined) throw new Error(`${name} 没有注册`)
  return found
}

const ctx = (cwd: string): EngineToolContext => ({
  cwd,
  signal: new AbortController().signal,
  sessionKey: 'thread-1',
})

async function errorOf(promise: Promise<unknown>): Promise<AppError | null> {
  return await promise.then(
    () => null,
    (error: unknown) => error as AppError,
  )
}

describe('HTML 源解析', () => {
  test('S2 path 来源：读取 HTML 文件并按文件目录解析相对图片；相对路径不许越出工作目录', async () => {
    const dir = await tempDir('intelligent-ui-src-')
    await writeFile(path.join(dir.path, 'shot.png'), PNG)
    await writeFile(path.join(dir.path, 'view.html'), '<div class="iu-card"><img src="./shot.png"></div>')
    const result = await tool('intelligent_ui').execute({ title: '文件视图', path: 'view.html' }, ctx(dir.path))
    const details = result.details as { readonly source: string; readonly html: string }
    expect(details.source).toBe('path')
    expect(details.html).toContain('data:image/png;base64,')
    expect(details.html).toContain('class="iu-card"')
    const escaped = await errorOf(resolveViewSource({ path: '../outside.html' }, dir.path))
    expect(escaped?.message).toContain('越出')
    const extension = await errorOf(resolveViewSource({ path: 'view.txt' }, dir.path))
    expect(extension?.message).toContain('.html')
    const missing = await errorOf(resolveViewSource({ path: 'missing.html' }, dir.path))
    expect(missing?.message).toContain('不存在')
    await dir.dispose()
  })

  test('S3 读不到或不是图片的本地引用报错；视口高度单位在执行时拒绝', async () => {
    const dir = await tempDir('intelligent-ui-src-')
    await writeFile(path.join(dir.path, 'fake.png'), Buffer.from('not an image'))
    const missing = await errorOf(
      tool('intelligent_ui').execute({ title: 't', html: '<img src="none.png">' }, ctx(dir.path)),
    )
    expect(missing?.code).toBe('kernel.invalid_params')
    expect(missing?.message).toContain('none.png')
    const fake = await errorOf(
      tool('intelligent_ui').execute({ title: 't', html: '<img src="fake.png">' }, ctx(dir.path)),
    )
    expect(fake?.message).toContain('fake.png')
    const vh = await errorOf(
      tool('intelligent_ui').execute({ title: 't', html: '<div style="height: 88vh"></div>' }, ctx(dir.path)),
    )
    expect(vh?.code).toBe('kernel.invalid_params')
    expect(vh?.message).toContain('88vh')
    await dir.dispose()
  })

  test('S4 预检工具：返回截图、测量高度与 console 错误；截图是 image/png 内容块', async () => {
    const dir = await tempDir('intelligent-ui-src-')
    const html =
      '<div class="iu-card" style="height: 140px">hi</div><script>console.log("hello"); console.warn("slow"); setTimeout(() => { throw new Error("boom") }, 10)</script>'
    const preview = await tool('intelligent_ui_preview').execute({ html, width: 480 }, ctx(dir.path))
    expect(preview.isError).toBeUndefined()
    expect(preview.images).toHaveLength(1)
    expect(preview.images?.[0]?.mimeType).toBe('image/png')
    expect(preview.images?.[0]?.data.startsWith('iVBOR')).toBe(true)
    const details = preview.details as {
      readonly width: number
      readonly contentHeight: number
      readonly capturedHeight: number
      readonly consoleMessages: readonly { readonly level: string; readonly text: string }[]
    }
    const png = Buffer.from(preview.images?.[0]?.data ?? '', 'base64')
    expect(png.readUInt32BE(16)).toBe(480)
    expect(png.readUInt32BE(20)).toBe(details.capturedHeight)
    expect(details.width).toBe(480)
    expect(details.contentHeight).toBeGreaterThanOrEqual(140)
    expect(details.capturedHeight).toBe(Math.min(4000, Math.max(80, details.contentHeight)))
    expect(details.consoleMessages).toContainEqual({ level: 'log', text: 'hello' })
    expect(details.consoleMessages).toContainEqual({ level: 'warning', text: 'slow' })
    expect(details.consoleMessages.some((entry) => entry.level === 'error' && entry.text.includes('boom'))).toBe(true)
    expect(preview.text).toContain('Preview rendered at 480×')
    const second = await tool('intelligent_ui_preview').execute(
      { html: '<div class="iu-card" style="height: 90px">second</div>', width: 320 },
      ctx(dir.path),
    )
    const secondDetails = second.details as {
      readonly width: number
      readonly contentHeight: number
      readonly consoleMessages: readonly { readonly level: string; readonly text: string }[]
    }
    expect(second.isError).toBeUndefined()
    expect(secondDetails.width).toBe(320)
    expect(secondDetails.contentHeight).toBeGreaterThanOrEqual(90)
    expect(secondDetails.consoleMessages).toEqual([])
    await dir.dispose()
  })
})
