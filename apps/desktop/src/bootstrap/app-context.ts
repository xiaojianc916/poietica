import type { BrowserRuntime } from '@poietica/domain-browser/ui/runtime'
import type { AppData } from '../app-data'
import type { UpdateController } from '../update-controller'

export interface AppContext {
  readonly data: AppData
  readonly updates: UpdateController
  readonly browsers: BrowserRuntime
}
