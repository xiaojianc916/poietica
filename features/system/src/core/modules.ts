import type { CoreModule } from '@poietica/core-kernel'
import diagnostics from './diagnostics'
import preferences from './preferences'
import python from './python'
import settings from './settings'

export const systemCoreModules: readonly CoreModule[] = [settings, preferences, diagnostics, python]
