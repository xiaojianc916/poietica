import path from 'node:path'
import type { AgentToolRegistry } from '@poietica/core-kernel'
import type { AttachmentsService } from '@poietica/feature-attachments/core-api'
import { ownerKeyOf } from '@poietica/feature-threads/core-api'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { isInside } from '@poietica/fs-kit'
import { z } from 'zod'

/*
 * agent 往对话里展示一张图（R-13）。
 *
 * 正文里的图只认附件协议 `poietica-asset://attachment/<sha256>`（file://、data:、http(s) 一律被拦），
 * 而协议处理器只读附件库那一棵树 —— 这是安全边界：任何被渲染的 markdown（包括模型被网页或文件
 * 内容诱导着复述的）都够得着它，放开成「任意路径」就等于界面能显示本机任意文件。所以不放宽协议，
 * 而是给 agent 一个**正式入口**：交路径，由 Core 走与输入框添加附件同一条导入管线，挂到这条对话
 * 名下，交回那一行 markdown。
 */

/** 能在对话里直接显示的扩展名：与附件协议处理器的内联白名单同一张 */
const SHOWABLE_EXTENSIONS: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'])
const SHOWABLE_LIST = 'png, jpg, jpeg, gif, webp, bmp, svg'

const showImageParams = z.object({
  path: z.string().min(1).describe('Path of the image file: absolute, or relative to the working directory.'),
  caption: z.string().optional().describe('Short description used as the alt text. Defaults to the file name.'),
})

/** markdown 图片的替代文字里不能有方括号与换行（会把这一行拆坏） */
function altOf(caption: string | undefined, fallback: string): string {
  const cleaned = (caption ?? '').replace(/[[\]\r\n]+/g, ' ').trim()
  return cleaned === '' ? fallback.replace(/[[\]\r\n]+/g, ' ').trim() : cleaned
}

/*
 * 相对路径按工作目录解析，且不许用 `..` 爬出去 —— 「相对本工作目录」这句话的边界就在这儿
 * （与 files 的 resolveLexical 同一条规矩）。绝对路径照收：agent 常把图写在别处，而它本来就有
 * 文件读权限；这一格只决定「展示哪张」，不决定「读不得到」。真正进渲染面的是附件库那一棵树。
 */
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
      'Markdown images that reference file://, data:, or http(s) URLs are blocked by the application.',
      `Supply the path of a file in one of the following supported formats: ${SHOWABLE_LIST} — for example, a chart you have just rendered, a screenshot,`,
      'or an image already stored on disk.',
      'The file is copied into the application; consequently, subsequent modifications to it do not alter what has already been displayed.',
      'The result is a single Markdown image line, which must be inserted verbatim into the reply at the position where the image is to appear.',
    ].join(' '),
    parameters: showImageParams,
    approval: 'read',
    async execute(params: z.output<typeof showImageParams>, ctx) {
      const file = resolveShowPath(ctx.cwd, params.path)
      const extension = path.extname(file).toLowerCase()
      if (!SHOWABLE_EXTENSIONS.has(extension)) {
        throw new AppError(
          SystemErrorCode.invalidParams,
          `不支持的图片类型「${extension === '' ? '无扩展名' : extension}」：只能展示 ${SHOWABLE_LIST}，请先转换成 PNG`,
        )
      }
      // 不存在、不是文件、超过 50 MB：导入管线自己抛中文错误（attachments.unreadable / too_large），原样交给模型
      const [imported] = await attachments.importPaths([file])
      if (imported === undefined || imported.previewUrl === null) {
        throw new AppError(SystemErrorCode.internal, `图片导入之后没有可显示的地址：${file}`)
      }
      // 挂到这条对话名下：不挂的话 24 小时后会被回收；删对话、分支对话都按这把 key 处理
      attachments.retain([imported.id], ownerKeyOf(ctx.sessionKey))
      return {
        text: `![${altOf(params.caption, imported.name)}](${imported.previewUrl})`,
        details: { attachmentId: imported.id },
      }
    },
  })
}
