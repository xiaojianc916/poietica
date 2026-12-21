export const CORE_NATIVE_ARTIFACTS = ['pi_natives.win32-x64.node'] as const
export const CORE_OPTIONAL_NATIVE_ARTIFACTS = [] as const
export const CORE_BUN_ARTIFACT = 'bun.exe'
export const CORE_ENTRY_ARTIFACT = 'core.js'
export const CORE_RUNTIME_ARTIFACT = 'runtime.js'
export const CORE_ARTIFACTS = [
  CORE_BUN_ARTIFACT,
  CORE_ENTRY_ARTIFACT,
  CORE_RUNTIME_ARTIFACT,
  ...CORE_NATIVE_ARTIFACTS,
] as const
