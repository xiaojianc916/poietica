import type { CoreModule } from '@poietica/core-kernel'
import models from './models'
import policy from './policy'
import settings from './settings'

export const agentCoreModules: readonly CoreModule[] = [models, settings, policy]
