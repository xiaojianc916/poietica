export { coreModules, featureDescriptors } from './modules.generated'

import type { RetiredCoreModule } from '@poietica/core-kernel'

export const retiredCoreModules: readonly RetiredCoreModule[] = [{ id: 'workbuddy', adr: 'ADR-009' }]
