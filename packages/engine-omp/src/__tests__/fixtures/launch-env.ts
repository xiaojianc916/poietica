import { captureLaunchEnv } from '../../bootstrap/launch-env'

const envDir = process.env.POIETICA_ENV_DIR!
process.chdir(envDir)
const snapshot = captureLaunchEnv()
await import('@oh-my-pi/pi-utils')
const removed = await snapshot.scrubInjected()
process.stdout.write(JSON.stringify({ removed, stillThere: process.env.FOO_INJECTED !== undefined }))
