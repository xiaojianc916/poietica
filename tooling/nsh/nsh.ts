import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const NSH_BIN = process.env.NSH_BIN ?? `${process.env.LOCALAPPDATA}\\nsh\\nsh\\bin\\nsh.exe`

const child = Bun.spawnSync([NSH_BIN, ...Bun.argv.slice(2)], {
  cwd: ROOT,
  stdio: ['inherit', 'inherit', 'inherit'],
})
process.exit(child.exitCode ?? 1)
