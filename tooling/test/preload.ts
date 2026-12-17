import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { isolateOmpForTests } from './omp-isolation'

process.env.PI_TEST_RUNTIME = '1'

isolateOmpForTests()

GlobalRegistrator.register({ url: 'http://localhost/', width: 1440, height: 900 })

if (!('bytes' in Response.prototype)) {
  Object.defineProperty(Response.prototype, 'bytes', {
    configurable: true,
    writable: true,
    value: async function bytes(this: Response): Promise<Uint8Array> {
      return new Uint8Array(await this.arrayBuffer())
    },
  })
}

const cancelAnimation = Animation.prototype.cancel

Animation.prototype.cancel = function cancel(this: Animation) {
  this.finished.catch(() => undefined)
  cancelAnimation.call(this)
}
