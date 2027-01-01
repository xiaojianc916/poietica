import type { Automation, AutomationRun } from '../contract/entities'

export interface Notice {
  readonly title: string
  readonly body: string
}

export function approvalNoticeBody(timeoutSeconds: number): string {
  return timeoutSeconds === 0
    ? '有一项操作需要你批准才能继续；本次运行不限时。'
    : '有一项操作需要你批准才能继续；超过本次运行时限会停止。'
}

export function noticeOf(
  automation: Pick<Automation, 'title' | 'notify' | 'timeoutSeconds'>,
  run: AutomationRun,
  moment: 'settled' | 'awaiting',
): Notice | null {
  if (automation.notify === 'never') return null
  const name = `「${automation.title}」`
  if (moment === 'awaiting') {
    return { title: `${name}等待你批准`, body: approvalNoticeBody(automation.timeoutSeconds) }
  }
  if (run.outcome === 'failed') return { title: `${name}运行失败`, body: run.message ?? '运行失败，点开查看详情。' }
  if (run.outcome !== 'succeeded') return null
  if (run.attention) return { title: `${name}需要你关注`, body: run.summary ?? '运行完成，点开查看结果。' }
  if (automation.notify === 'always') return { title: `${name}已完成`, body: run.summary ?? '运行完成，点开查看结果。' }
  return null
}
