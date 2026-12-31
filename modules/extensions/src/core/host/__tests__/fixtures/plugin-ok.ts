interface Context {
  readonly logger: { info(message: string): void }
  readonly tools: { register(name: string, handler: (input: unknown) => Promise<unknown>): void }
}

export default {
  activate(ctx: Context) {
    ctx.logger.info('activating')
    ctx.tools.register('sync_project', async (input) => ({ echoed: input }))
  },
  deactivate() {},
}
