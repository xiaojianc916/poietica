import { open } from 'node:fs/promises'
import path from 'node:path'
import type { AgentToolRegistry } from '@poietica/core-kernel'
import { attachmentsErrors } from '@poietica/feature-attachments/contract'
import { type AttachmentsService, IMAGE_HEADER_BYTES, imageInfoOf } from '@poietica/feature-attachments/core-api'
import { ownerKeyOf } from '@poietica/feature-threads/core-api'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { isInside } from '@poietica/fs-kit'
import { z } from 'zod'

const SHOWABLE_MIMES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'image/heic',
])
const SHOWABLE_LIST = 'png, jpg, jpeg, gif, webp, svg, heic'

const showImageParams = z.object({
  path: z.string().min(1).describe('Path of the image file: absolute, or relative to the working directory.'),
  caption: z.string().optional().describe('Short caption shown under the image and used as its alt text.'),
})

const DESCRIPTION = [
  'Show an existing image file to the user in this conversation. The image appears automatically at the point where you call this tool; do not paste its path or a Markdown image into your reply.',
  `Supported formats: ${SHOWABLE_LIST}. Supply an absolute path, or a path relative to the working directory (relative paths must stay inside it).`,
  'The file is copied into the application, so later changes to the original file do not alter what was shown.',
  'The image is not added to your model context; use read if you need to see the image yourself.',
  'Use show_image for a single existing image file, such as a screenshot, a rendered chart, or an image you generated. For charts, diagrams, mockups or interactive views, use intelligent_ui_preview and intelligent_ui instead.',
].join(' ')

function resolveShowPath(cwd: string, input: string): string {
  const given = input.trim()
  if (given === '' || given.includes('\0')) {
    throw new AppError(SystemErrorCode.invalidParams, `无效的图片路径：${JSON.stringify(input)}`, { path: input })
  }
  const absolute = path.resolve(cwd, given)
  if (!path.isAbsolute(given) && !isInside(cwd, absolute, { orEqual: true })) {
    throw new AppError(SystemErrorCode.invalidParams, `相对路径越出了工作目录：${input}`, { path: input })
  }
  return absolute
}

async function readImageHeader(file: string): Promise<Uint8Array> {
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(file, 'r')
    const stat = await handle.stat()
    if (!stat.isFile()) throw new AppError(SystemErrorCode.invalidParams, `不是文件：${file}`)
    const length = Math.min(stat.size, IMAGE_HEADER_BYTES)
    if (length === 0) return new Uint8Array()
    const buffer = Buffer.alloc(length)
    let offset = 0
    while (offset < length) {
      const { bytesRead } = await handle.read(buffer, offset, length - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    return buffer.subarray(0, offset)
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError(attachmentsErrors.unreadable, `无法读取图片：${file}`, { cause: String(error) })
  } finally {
    if (handle !== undefined) await handle.close().catch(() => undefined)
  }
}

function unsupportedImage(file: string, info: { readonly mime: string } | null, input: string): AppError {
  const extension = path.extname(file).toLowerCase()
  const detected = info !== null ? `实际格式 ${info.mime}` : extension === '' ? '无扩展名' : `扩展名 ${extension}`
  return new AppError(
    SystemErrorCode.invalidParams,
    `不支持的图片类型（${detected}）：只支持 ${SHOWABLE_LIST}，先转换成 PNG 再试`,
    { path: input },
  )
}

function captionOf(raw: string | undefined): string | undefined {
  const caption = (raw ?? '').trim()
  return caption === '' ? undefined : caption
}

export function registerImageTool(d: {
  readonly tools: AgentToolRegistry
  readonly attachments: AttachmentsService
}): void {
  const { attachments, tools } = d
  tools.register({
    name: 'show_image',
    label: '展示图片',
    description: DESCRIPTION,
    parameters: showImageParams,
    approval: 'read',
    async execute(params: z.output<typeof showImageParams>, ctx) {
      const file = resolveShowPath(ctx.cwd, params.path)
      const info = imageInfoOf(await readImageHeader(file))
      if (info === null || !SHOWABLE_MIMES.has(info.mime)) {
        throw unsupportedImage(file, info, params.path)
      }
      const [imported] = await attachments.importPaths([file])
      if (imported === undefined) {
        throw new AppError(SystemErrorCode.internal, `图片导入之后没有记录：${file}`)
      }
      attachments.retain([imported.id], ownerKeyOf(ctx.sessionKey))
      const caption = captionOf(params.caption)
      return {
        text: `Image "${imported.name}" is now shown to the user at this point in the conversation. Do not repeat it as Markdown or describe it unless the user asks.`,
        details: {
          kind: 'image',
          attachmentId: imported.id,
          sha256: imported.sha256,
          name: imported.name,
          mime: imported.mime,
          size: imported.size,
          ...(info.width === undefined ? {} : { width: info.width }),
          ...(info.height === undefined ? {} : { height: info.height }),
          ...(caption === undefined ? {} : { caption }),
        },
      }
    },
  })
}
