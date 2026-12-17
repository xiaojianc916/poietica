import { installStdoutGuard } from '../../bootstrap/stdout-guard'

const writeFrame = installStdoutGuard()
console.log('from-console-log')
process.stdout.write('from-stdout-write\n')
writeFrame('\x1e{"ok":true}\n')
