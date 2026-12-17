import type { RuntimeServices } from '@poietica/runtime-protocol'

export type ConversationRuntime = RuntimeServices['sessions'] & Pick<RuntimeServices, 'models' | 'settings'>
