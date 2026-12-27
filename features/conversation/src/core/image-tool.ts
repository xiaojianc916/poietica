import path from 'node:path'
import type { AgentToolRegistry } from '@poietica/core-kernel'
import type { AttachmentsService } from '@poietica/feature-attachments/core-api'
import { ownerKeyOf } from '@poietica/feature-threads/core-api'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { isInside } from '@poietica/fs-kit'
import { z } from 'zod'

const SHOWABLE_EXTENSIONS: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'])
const SHOWABLE_LIST = 'png, jpg, jpeg, gif, webp, bmp, svg'

const showImageParams = z.object({
  path: z.string().min(1).describe('Path of the image file: absolute, or relative to the working directory.'),
  caption: z.string().optional().describe('Short description used as the alt text. Defaults to the file name.'),
})

function altOf(caption: string | undefined, fallback: string): string {
  const cleaned = (caption ?? '').replace(/[[\]\r\n]+/g, ' ').trim()
  return cleaned === '' ? fallback.replace(/[[\]\r\n]+/g, ' ').trim() : cleaned
}

function resolveShowPath(cwd: string, input: string): string {
  const given = input.trim()
  const absolute = path.resolve(cwd, given)
  if (!path.isAbsolute(given) && !isInside(cwd, absolute, { orEqual: true })) {
    throw new AppError(SystemErrorCode.invalidParams, `相对路径越出了工作目录：${input}`, { path: input })
  }
  return absolute
}

export function registerImageTool(d: {
  readonly tools: AgentToolRegistry
  readonly attachments: AttachmentsService
}): void {
  const { attachments, tools } = d
  tools.register({
    name: 'show_image',
    label: '展示图片',
    description: [
      'Show an image file to the user in this chat. This is the only supported means of displaying an image in the conversation.',
      `Supply the path of a file in one of the following supported formats: ${SHOWABLE_LIST} — for example, a chart you have just rendered, a screenshot,`,
      'or an image already stored on disk.',
      'The file is copied into the application; consequently, subsequent modifications to it do not alter what has already been displayed.',
      'The result is a single Markdown image line, which must be inserted verbatim into the reply at the position where the image is to appear; never replace it with a $$IMG<n>$$ inline-reference token.',
      'Use show_image for a single existing image file; for charts, diagrams, mockups or interactive views, use intelligent_ui_preview and intelligent_ui instead.',
    ].join(' '),
    parameters: showImageParams,
    approval: 'read',
    async execute(params: z.output<typeof showImageParams>, ctx) {
      const file = resolveShowPath(ctx.cwd, params.path)
      const extension = path.extname(file).toLowerCase()
      if (!SHOWABLE_EXTENSIONS.has(extension)) {
        throw new AppError(
          SystemErrorCode.invalidParams,
          `不支持的图片类型「${extension === '' ? '无扩展名' : extension}」：只能展示 ${SHOWABLE_LIST}，先转换成 PNG 再试`,
        )
      }
      const [imported] = await attachments.importPaths([file])
      if (imported === undefined || imported.previewUrl === null) {
        throw new AppError(SystemErrorCode.internal, `图片导入之后没有可显示的地址：${file}`)
      }
      attachments.retain([imported.id], ownerKeyOf(ctx.sessionKey))
      return {
        text: `![${altOf(params.caption, imported.name)}](${imported.previewUrl})`,
        details: { attachmentId: imported.id },
      }
    },
  })
}
