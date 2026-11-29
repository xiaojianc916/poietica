/**
 * 顶层致命错误的最后通道：日志系统可能还没有建立，先按 Core 的 stderr JSONL 约定写一条 fatal 记录，
 * 再以退出码退出 —— Host 见到 1 当崩溃退避重启，见到 4 / 5 当确定性失败直接进 failed。
 */
function fatal(scope: string, error: unknown): void {
  // code 必须带上：判据是 core 日志里能看到 kernel.unhandled_method
  const code =
    typeof (error as { code?: unknown } | null)?.code === 'string' ? (error as { code: string }).code : undefined
  const record = {
    ts: Date.now(),
    level: 'error',
    event: 'core.fatal',
    proc: 'core',
    scope,
    msg: 'fatal',
    ...(code === undefined ? {} : { code }),
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof Error && error.stack !== undefined ? { stack: error.stack } : {}),
  }
  try {
    process.stderr.write(`${JSON.stringify(record)}\n`)
  } catch {
    // stderr 已关闭：没有别的通道了
  }
}

/*
 * 06 页 §2.7：顶层兜底 —— 任何未捕获异常 / 未处理拒绝写一条 fatal 日志（stderr JSONL：
 * 这一刻 core 日志的写入器可能还没建好，Host 把 stderr 记进 main 日志），随后退出码 1，
 * Host 按崩溃处理（退避重启）。
 */
process.on('uncaughtException', (error) => {
  fatal('uncaughtException', error)
  process.exit(1)
})
process.on('unhandledRejection', (error) => {
  fatal('unhandledRejection', error)
  process.exit(1)
})
{
  // Core 只负责 serve；runtime 模式由独立的 poietica-runtime.exe 承担（P3b）。
  // ③ serve 的全部依赖都动态导入，启动失败按类型决定退出码。
  const { serve } = await import('./serve')
  const { coreStartFailureExitCode } = await import('@poietica/core-kernel')
  try {
    await serve()
  } catch (error) {
    fatal('serve', error)
    process.exit(coreStartFailureExitCode(error))
  }
}
