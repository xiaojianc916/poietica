import { defineCoreModule } from '@poietica/core-kernel'
import { SettingsServiceToken } from '@poietica/domain-system/services'
import { createPreferencesProvider } from './provider'

export default defineCoreModule({
  id: 'preferences',
  dependsOn: ['settings'],
  setup(ctx) {
    ctx.services.get(SettingsServiceToken).registerProvider(createPreferencesProvider(ctx.host))
  },
})
