export const CORE_NATIVE_ARTIFACTS = ['pi_natives.win32-x64.node'] as const
export const CORE_OPTIONAL_NATIVE_ARTIFACTS = [] as const
export const CORE_RUNTIME_ARTIFACT = 'poietica-runtime.exe'
export const CORE_ARTIFACTS = ['poietica-core.exe', CORE_RUNTIME_ARTIFACT, ...CORE_NATIVE_ARTIFACTS] as const
