interface Call {
  progress(event: { readonly message: string; readonly percent?: number }): void
}

interface Context {
  readonly tools: {
    register(name: string, handler: (input: unknown, call: Call) => Promise<unknown>): void
  }
}

export default {
  activate(ctx: Context) {
    ctx.tools.register('echo_tool', async (input) => ({ text: `echo:${JSON.stringify(input)}` }))
    ctx.tools.register('slow_tool', async (_input, call) => {
      call.progress({ message: '开始' })
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      return { text: '慢工具完成' }
    })
    ctx.tools.register('fail_tool', async () => ({ text: '业务失败', isError: true }))
    ctx.tools.register('throw_tool', async () => {
      throw new Error('工具内部错误')
    })
  },
}
