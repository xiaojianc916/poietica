import { createStdioTransport } from '@poietica/rpc/stdio'
import { createRuntimeKernel } from '@poietica/runtime-kernel'
import type { ArpEventParams } from '@poietica/runtime-protocol'
import { createTestLogger } from '@poietica/testing/core'
import { createFakeEngine } from '@poietica/testing/runtime'
import { createArpHandlers } from '../../handlers'

const engine = createFakeEngine()
engine.freezeTools()
const logger = createTestLogger()
let kernel: ReturnType<typeof createRuntimeKernel>
const arp = createArpHandlers({
  engine,
  callCore: async () => ({}),
  emit: (p: ArpEventParams) => kernel.peer.notify('runtime.event', p),
})
kernel = createRuntimeKernel({
  transport: createStdioTransport({
    input: process.stdin,
    writeFrame: (frame) => process.stdout.write(frame),
    onStray: () => undefined,
  }),
  logger,
  info: { runtimeVersion: 'test', engineVersion: 'fake' },
  handlers: arp.handlers,
})
