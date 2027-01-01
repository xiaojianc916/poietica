import { installStdoutGuard } from '@poietica/foundation/platform'

const writeFrame = installStdoutGuard()
console.log('from-console-log')
process.stdout.write('from-stdout-write\n')
writeFrame('\x1e{"ok":true}\n')
