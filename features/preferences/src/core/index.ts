import { defineCoreModule } from '@poietica/core-kernel'
import { SettingsServiceToken } from '@poietica/feature-settings/core-api'
import { createPreferencesProvider } from './provider'

export default defineCoreModule({
  id: 'preferences',
  kind: 'domain',
  dependsOn: ['settings'],
  setup(ctx) {
    ctx.services.get(SettingsServiceToken).registerProvider(createPreferencesProvider(ctx.host))
  },
})
