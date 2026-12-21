export const CORE_NATIVE_ARTIFACTS = ['pi_natives.win32-x64.node'] as const
export const CORE_OPTIONAL_NATIVE_ARTIFACTS = [] as const
export const CORE_EXECUTABLE_ARTIFACT = 'poietica.exe'
export const CORE_ARTIFACTS = [CORE_EXECUTABLE_ARTIFACT, ...CORE_NATIVE_ARTIFACTS] as const
