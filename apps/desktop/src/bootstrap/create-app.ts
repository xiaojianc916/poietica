import { BrowserRuntime } from '@poietica/domain-browser/ui/runtime'
import { AppData } from '../app-data'
import { UpdateController } from '../update-controller'
import type { AppContext } from './app-context'

let shared: AppContext | null = null

export function createApp(): AppContext {
  const data = new AppData()
  return {
    data,
    updates: new UpdateController({ error: (message) => data.notify(message, 'error') }),
    browsers: new BrowserRuntime(),
  }
}

export function sharedApp(): AppContext {
  shared ??= createApp()
  return shared
}
