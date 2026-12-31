import type { RuntimeServices } from '@poietica/runtime/contract'

export type ConversationRuntime = RuntimeServices['sessions'] & Pick<RuntimeServices, 'models' | 'settings'>
