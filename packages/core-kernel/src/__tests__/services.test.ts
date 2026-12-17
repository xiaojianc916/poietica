import { describe, expect, test } from 'bun:test'
import { type AppError, defineServiceToken, SystemErrorCode } from '@poietica/foundation'
import { defineCoreModule } from '../module'
import { makeKernel } from './helpers'

describe('core-kernel 服务装配', () => {
  test('模块只能提供自己 owner 的令牌；拿别人的令牌 provide → kernel.service_access_denied', async () => {
    const foreign = defineServiceToken<{ v: number }>('alpha', 'AlphaService')
    let caught: unknown
    await makeKernel([
      defineCoreModule({
        id: 'beta',
        setup: (ctx) => {
          try {
            ctx.services.provide(foreign, { v: 1 })
          } catch (e) {
            caught = e
          }
        },
      }),
    ])
    expect((caught as AppError)?.code).toBe(SystemErrorCode.serviceAccessDenied)
  })

  test('dependsOn 表达的允许集合决定 tryGet：未声明返回 access_denied，声明了但未提供返回 undefined', async () => {
    const alpha = defineServiceToken<{ v: number }>('alpha', 'AlphaService')
    const errors: string[] = []
    let optional: { v: number } | undefined = { v: -1 }
    await makeKernel([
      defineCoreModule({ id: 'alpha', setup: () => undefined }),
      defineCoreModule({
        id: 'beta',
        dependsOn: ['alpha'],
        setup: (ctx) => {
          optional = ctx.services.tryGet(alpha)
        },
      }),
      defineCoreModule({
        id: 'gamma',
        setup: (ctx) => {
          try {
            ctx.services.tryGet(alpha)
          } catch (e) {
            errors.push((e as AppError).code)
          }
        },
      }),
    ])
    expect(optional).toBeUndefined()
    expect(errors).toEqual([SystemErrorCode.serviceAccessDenied])
  })
})
