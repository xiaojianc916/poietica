import { defineErrors } from '@poietica/contract-kit'

export const conversationErrors = defineErrors('conversation', {
  thread_not_found: '对话不存在',
  thread_busy: '对话正在运行，先停止再继续',
  thread_empty: '对话还没有任何内容',
  interaction_not_found: '这个请求已经失效',
  thread_start_failed: '无法开始新的对话',
  submit_dropped: '这句话没能发出',
  submit_cancelled: '这句话已停止',
  core_restarted: 'Core 已重启，这条消息没有发出',
})
