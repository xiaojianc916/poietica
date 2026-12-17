/*
 * 对话内智能界面的 nsh 入口：ToolCard 通过装配层调用 IntelligentUiCard。
 * 契约、外壳、桥与导出逻辑在这里；具体接线（threadId、发话、RPC）由 apps/desktop 的 AppData 提供。
 */

export { exportFileNameOf, type IntelligentUiState } from '../contract'
export { type CaptureArea, type CaptureRect, captureAreaOf } from './capture'
export {
  type CardBanner,
  IntelligentUiCard,
  type IntelligentUiCardProps,
  type IntelligentUiDeps,
  type IntelligentUiRowView,
} from './card'
export { type StandaloneInput, standaloneHtml } from './export'
