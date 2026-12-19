export { WorkBuddyClientError, type WorkBuddyClientErrorCode } from './errors'
export { configureWorkBuddyState, type WorkBuddyClientState } from './plugin/workbuddy'
export {
  createWorkBuddyProxyHandler,
  randomProxySecret,
  startWorkBuddyProxy,
  type WorkBuddyAccountFailure,
  type WorkBuddyFailureKind,
  type WorkBuddyProxy,
  type WorkBuddyProxyAccount,
  type WorkBuddyProxyAccounts,
  type WorkBuddyProxyOptions,
} from './proxy'
export {
  createSession,
  listModelCatalogue,
  listModels,
  startBrowserSignIn,
  type WorkBuddyModelCatalogue,
} from './session'
export type {
  WorkBuddyAuthType,
  WorkBuddyCheckin,
  WorkBuddyCheckinOutcome,
  WorkBuddyCredentials,
  WorkBuddyModel,
  WorkBuddySession,
  WorkBuddySessionHooks,
  WorkBuddySignIn,
  WorkBuddyUsage,
  WorkBuddyUsageWindow,
} from './types'
