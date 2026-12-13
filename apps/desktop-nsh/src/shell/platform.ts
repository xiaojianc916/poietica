/*
 * 外壳的平台启动细节：Core 是独立的 Windows 可执行文件，nsh 的 process.spawn 不经过 shell。
 * 只有这个文件允许出现 cmd.exe / .exe / Windows 路径（check:ratchet 的 platform-branch 白名单）。
 * 打包后路径要改成随包分发的 sidecar；开发期先钉仓库构建产物。
 */

export const CORE_EXE = 'D:\\xiaojianc\\poietica\\apps\\core\\dist\\poietica-core.exe'

export function spawnCore(dataRoot: string): ReturnType<typeof process.spawn> {
  return process.spawn(
    'cmd.exe',
    ['/d', '/c', 'call', CORE_EXE, 'serve', '--data-root', dataRoot, '--log-level', 'info'],
    { stdin: 'pipe', lines: true },
  )
}
