import { captureLaunchEnv, dispatchChildMode } from '@poietica/runtime-protocol-omp/bootstrap'

const launchEnv = captureLaunchEnv()
await dispatchChildMode()

const { runRuntimeMode } = await import('./runtime-main')
await runRuntimeMode(launchEnv)
