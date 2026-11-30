import type { InteractionAnswer } from '@poietica/runtime-protocol'
import type { InteractionDraft } from './broker'

/*
 * omp 的正式授权入口 uiContext.approve(...)：标题首行的 `Allow tool:` 与后续细节由这里拆开。
 * 回退 select 那条路（没有实现 approve 的宿主）对本仓不可达 —— 我们始终实现了 approve，bundled omp
 * 只在 `e.approve` 缺席时才退回 select；随之删掉的识别逻辑不再需要。
 */

/** 标题里那一行的前缀；正本 tools/approval.ts 的 formatApprovalPrompt：`Allow tool: ${tool.name}` */
const APPROVAL_LINE = 'Allow tool:'

/** 一次授权问话：批准什么（工具名）与它将要做什么（原样细节） */
export interface ApprovalPrompt {
  readonly tool: string
  /** 那一行之后的全部内容，原样保留不翻译；没有可说的就是 null */
  readonly detail: string | null
}

/** 第一条以 `Allow tool:` 开头的行冒号后的内容，取不到就是 null。认不出时**不编**一个名字：那一格既是屏幕上的说法、也是会话级放行的设置键 */
export function approvalToolOf(title: string): string | null {
  const line = findLine(title)
  if (line === undefined) return null
  const tool = line.trim().slice(APPROVAL_LINE.length).trim()
  return tool === '' ? null : tool
}

/* 「要不要允许 Bash」回答不了任何问题：人要知道的是**将跑哪条命令**。omp 把工具自报的细节（bash 的 `Command: …`、write 的路径）逐行拼在 `Allow tool: <name>` 之后 */
export function approvalDetailOf(title: string): string | null {
  const lines = title.split('\n')
  const at = lines.findIndex((line) => line.trim().startsWith(APPROVAL_LINE))
  const said = (at === -1 ? title : lines.slice(at + 1).join('\n')).trim()
  return said === '' ? null : said
}

/**
 * 一次授权问话 → 产品交互草稿（标题是产品说法，工具名与细节各归各格）。
 *
 * `allowSessionScope` 由调用方定：approve 正式入口按 prompt.session 是否有值来定
 * （没有这一档就不给产品画一颗上游不认的按钮）。
 */
export function approvalInteraction(
  prompt: ApprovalPrompt,
  options: { readonly allowSessionScope?: boolean } = {},
): InteractionDraft {
  return {
    kind: 'approval',
    tool: prompt.tool,
    title: `允许使用工具：${prompt.tool}`,
    detail: prompt.detail ?? '',
    allowSessionScope: options.allowSessionScope ?? true,
  }
}

/** 这一答复是不是「本次会话都放行」；调用方据此 grantToolForSession（写会话 overlay，不落盘） */
export function approvalGrantsSession(answer: InteractionAnswer): boolean {
  return answer.kind === 'approval' && answer.decision === 'approve' && answer.scope === 'session'
}

/** 标题里第一条 `Allow tool:` 行（原样，不 trim） */
function findLine(title: string): string | undefined {
  return title.split('\n').find((entry) => entry.trim().startsWith(APPROVAL_LINE))
}
