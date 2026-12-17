import type { CoreModuleDescriptor, CoreModuleDescriptorView } from './module'

const CREATE_TABLE = /CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([A-Za-z_][A-Za-z0-9_]*)/gi

function tablesOf(descriptor: CoreModuleDescriptor): readonly string[] {
  const names = new Set<string>()
  for (const migration of descriptor.module.migrations ?? []) {
    for (const match of migration.sql.matchAll(CREATE_TABLE)) {
      const name = match[1]
      if (name !== undefined) names.add(name)
    }
  }
  return [...names]
}

function describeCoreModule(descriptor: CoreModuleDescriptor): CoreModuleDescriptorView {
  const module = descriptor.module
  return {
    ...descriptor,
    rpc: {
      methods: (module.contract?.methods ?? []).map((method) => method.name),
      notifications: (module.contract?.notifications ?? []).map((notification) => notification.name),
    },
    events: (module.events ?? []).map((event) => `${event.ownerModule}.${event.name}`),
    tables: tablesOf(descriptor),
    settings: [...(module.settings ?? [])],
  }
}

export function describeCoreModules(descriptors: readonly CoreModuleDescriptor[]): readonly CoreModuleDescriptorView[] {
  return descriptors.map(describeCoreModule)
}
