/*
 * status 区：目标、输入框上沿的状态胶囊与入口提示。区与区之间只能经本文件互相引用。
 */

export type { GoalActionHandler } from '@poietica/conversation-kit/model'
export { ConversationStatusBar } from './conversation-status-bar'
export { EntryNotices } from './entry-notices'
export { runGoalAction } from './goal/goal-actions'
export { type GoalActions, GoalStatusChip, useGoalActions } from './goal/goal-status'
