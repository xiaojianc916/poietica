import './omp-resolve-compat'
import type { Logger } from '@poietica/foundation'
import type { DataLayout } from '@poietica/runtime-layout'
import { prepareRelayToken } from './bootstrap/relay-token'
import { createOmpEngineWith } from './create-engine'
import type { OmpEngine } from './engine'
import { OMP_VERSION } from './omp-version'
import { pickFreePort } from './relay-port'

export interface CreateOmpEngineOptions {
  readonly layout: DataLayout
  readonly logger: Logger
  readonly appVersion: string
  readonly engineVersion?: string
  readonly relayPort?: number
}

export async function createOmpEngine(o: CreateOmpEngineOptions): Promise<OmpEngine> {
  const relayPort = o.relayPort ?? (await pickFreePort())
  prepareRelayToken(o.layout)
  return await createOmpEngineWith({ ...o, relayPort, engineVersion: o.engineVersion ?? OMP_VERSION }, null)
}

export { type ArpHandlers, type ArpHandlersDeps, createArpHandlers } from './arp/handlers'

export { createOmpRuntimeWorker } from './arp/runtime'

export type { OmpEngine } from './engine'
