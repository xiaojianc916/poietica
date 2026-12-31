import type { CoreModule } from '@poietica/core-kernel'
import auditModule from './audit'
import usageModule from './usage'

export { auditModule, usageModule }

export const insightsCoreModules: readonly CoreModule[] = [usageModule, auditModule]
