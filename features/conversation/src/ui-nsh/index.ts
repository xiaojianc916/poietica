/* 会话功能的 nsh 界面入口：入口页、对话页与时间线会话。 */

export { Home, type HomeProps } from './home'
export { ImageLightbox, type ImageLightboxProps } from './image-lightbox'
export { imagesOfDocument, type LightboxImage, type LightboxRequest } from './lightbox-model'
export {
  EMPTY_SIDE_THREAD,
  fresherTopic,
  latestSideTurn,
  runningTopicOf,
  SideSession,
  type SideThreadView,
  type SideTopicView,
  type SideTurnStatus,
  type SideTurnView,
  selectedTopicOf,
  sideTopicMeta,
  titleOfTopic,
} from './side-session'
export {
  type AvailableCommand,
  availableCommands,
  type CommandContext,
  type CommandEffect,
  type CommandOutputTone,
  type CommandOutputView,
  type CommandPlace,
  type CommandResolution,
  type CommandStatus,
  decideSlash,
  type NativeAction,
  pickChoice,
  planValueOf,
  resolveCommand,
  type SlashCommandWire,
} from './slash-commands'
export { SubagentPanel, type SubagentPanelProps } from './subagent-panel'
export { ThreadTitleMenu, type ThreadTitleMenuProps } from './thread-title-menu'
export { ThreadView, type ThreadViewProps, type ToolCardRenderArgs, type ToolCardRenderer } from './thread-view'
export { agentTypeOf, type DelegateRow, delegateRowsOf, faceStatusOf, sayAgentType } from './timeline/delegate'
export { applyEvent, emptyState, stateFromPage, type TimelineEvent, type TranscriptState } from './timeline/events'
export { type Row, rowsFromPage } from './timeline/model'
export {
  ConversationStatusBar,
  formatSpan,
  type StatusBarProps,
  type StatusGitData,
  type StatusGitFile,
  type StatusGitStatus,
} from './timeline/status-bar'
export { ThreadSession } from './timeline/thread-session'
export { facetsOf, type ToolFacets, type ToolShape } from './timeline/tool-view'
export {
  addedLabel,
  baseNameOf,
  describeRewind,
  directoryOf,
  fileCountLabel,
  removedLabel,
  type TurnChangesFile,
  type TurnChangesView,
  type TurnRewindPreview,
} from './timeline/turn-changes-model'
