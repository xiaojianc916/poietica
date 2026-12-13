/*
 * nsh CLI 定位器：nsh 不在 PATH 上（装在 %LOCALAPPDATA%\nsh\nsh\bin\nsh.exe）。
 *
 *   bun run nsh check apps/desktop-nsh
 *   bun run nsh test apps/desktop-nsh --target windows
 *
 * 覆盖：设 NSH_BIN 指向别的 nsh。
 */
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const NSH_BIN = process.env.NSH_BIN ?? `${process.env.LOCALAPPDATA}\\nsh\\nsh\\bin\\nsh.exe`

const child = Bun.spawnSync([NSH_BIN, ...Bun.argv.slice(2)], {
  cwd: ROOT,
  stdio: ['inherit', 'inherit', 'inherit'],
})
process.exit(child.exitCode ?? 1)
