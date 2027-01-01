import { defineErrors } from '@poietica/rpc/contract'

export const automationsErrors = defineErrors('automations', {
  not_found: '定时任务不存在',
  invalid_schedule: '计划表达式无效',
  already_running: '这个任务正在运行',
  run_not_found: '运行记录不存在',
  invalid_thread: '续用的对话不可用',
  invalid_workspace: '所选工作区不可用于定时任务',
  not_in_run: '这条对话当前没有在运行的定时任务',
  forbidden_in_run: '定时任务运行中不能管理定时任务',
  create_limit: '定时任务数量已达上限',
  invalid_timeout: '单次运行时限必须为 0（不限时）或 30 到 86400 秒',
})
