import { dispatchProcessMode } from '../../../bootstrap/process-mode'

await dispatchProcessMode()
process.stderr.write('不是维护模式\n')
process.exit(3)
