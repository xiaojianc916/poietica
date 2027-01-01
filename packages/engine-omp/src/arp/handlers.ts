import { AppError, SystemErrorCode } from '@poietica/foundation'
import { jsonValue } from '@poietica/rpc'
import type { AgentEngine, EngineSession } from '@poietica/runtime/contract'
import {
  type ArpEventParams,
  arpEngineCallParams,
  arpEngineRegisterToolParams,
  arpLoginAuthParams,
  arpLoginCancelParams,
  arpLoginParams,
  arpLoginProgressParams,
  arpLoginPromptParams,
  arpMethods,
  arpSessionCallParams,
  arpSessionOpenParams,
  arpSessionPageParams,
} from '@poietica/runtime/contract'
import { z } from 'zod'
import { arpEngineCallDispatch, arpSessionCallDispatch } from './calls'

export interface ArpHandlersDeps {
  readonly engine: AgentEngine
  readonly emit: (p: ArpEventParams) => void
  readonly callCore: (method: string, params: unknown) => Promise<unknown>
}

export interface ArpHandlers {
  readonly handlers: Readonly<Record<string, (params: unknown) => unknown>>
  readonly dispose: () => Promise<void>
}

function parse<T>(schema: z.ZodType<T>, params: unknown): T {
  const result = schema.safeParse(params)
  if (!result.success) throw new AppError(SystemErrorCode.invalidParams, 'ARP 参数无效')
  return result.data
}

function parseResult<T>(schema: z.ZodType<T>, value: unknown, method: string): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new AppError(SystemErrorCode.internal, `ARP 结果无效：${method}`)
  return result.data
}

export function createArpHandlers(d: ArpHandlersDeps): ArpHandlers {
  const sessions = new Map<string, { session: EngineSession; dispose: () => void }>()
  const tools = new Map<string, { dispose: () => void }>()
  const logins = new Map<string, AbortController>()

  const close = async (key: string): Promise<void> => {
    const held = sessions.get(key)
    if (held === undefined) return
    sessions.delete(key)
    held.dispose()
    await held.session.dispose()
  }

  const registerTool = (dynamic: boolean) => (params: unknown) => {
    const input = parse(arpEngineRegisterToolParams, params)
    tools.get(input.name)?.dispose()
    const spec = {
      name: input.name,
      label: input.label,
      description: input.description,
      parameters: z.record(z.string(), z.unknown()),
      parametersJsonSchema: input.parametersJsonSchema,
      approval: input.approval,
      ...(input.streamInput === undefined ? {} : { streamInput: input.streamInput }),
      execute: async (toolParams: unknown, ctx: { readonly cwd: string; readonly sessionKey: string }) => {
        const result = parse(
          z.object({
            text: z.string(),
            details: z.unknown().optional(),
            images: z.array(z.object({ data: z.string(), mimeType: z.string() })).optional(),
            isError: z.boolean().optional(),
          }),
          jsonValue(
            await d.callCore(arpMethods.toolExecute, {
              name: input.name,
              params: toolParams,
              cwd: ctx.cwd,
              sessionKey: ctx.sessionKey,
            }),
          ),
        )
        return {
          text: result.text,
          ...(result.details === undefined ? {} : { details: result.details }),
          ...(result.images === undefined ? {} : { images: result.images }),
          ...(result.isError === undefined ? {} : { isError: result.isError }),
        }
      },
    }
    const disposable = dynamic ? d.engine.registerDynamicTool(spec) : d.engine.registerTool(spec)
    tools.set(input.name, { dispose: () => disposable.dispose() })
    return {}
  }

  return {
    handlers: {
      [arpMethods.modelsLogin]: async (params) => {
        const input = parse(arpLoginParams, params)
        const controller = new AbortController()
        logins.set(input.loginId, controller)
        try {
          return await d.engine.models.login(input.providerId, {
            onAuth: (info) => {
              void d.callCore(arpMethods.loginAuth, parse(arpLoginAuthParams, { loginId: input.loginId, info }))
            },
            onProgress: (message) => {
              void d.callCore(
                arpMethods.loginProgress,
                parse(arpLoginProgressParams, { loginId: input.loginId, message }),
              )
            },
            onPrompt: async (prompt) => {
              const result = jsonValue(
                await d.callCore(
                  arpMethods.loginPrompt,
                  parse(arpLoginPromptParams, { loginId: input.loginId, prompt }),
                ),
              ) as { value: string }
              return result.value
            },
            signal: controller.signal,
          })
        } finally {
          logins.delete(input.loginId)
        }
      },
      [arpMethods.loginCancel]: (params) => {
        const input = parse(arpLoginCancelParams, params)
        logins.get(input.loginId)?.abort()
        return {}
      },
      [arpMethods.engineRegisterTool]: registerTool(false),
      [arpMethods.engineRegisterDynamicTool]: registerTool(true),
      [arpMethods.engineUnregisterTool]: (params) => {
        const input = parse(z.object({ name: z.string().min(1) }), params)
        tools.get(input.name)?.dispose()
        tools.delete(input.name)
        return {}
      },
      [arpMethods.engineSnapshot]: () => ({
        groupOrder: [...d.engine.settings.groupOrder],
        browserRelay: d.engine.browserRelay(),
      }),
      [arpMethods.engineCall]: async (params) => {
        const input = parse(arpEngineCallParams, params)
        const call = arpEngineCallDispatch[input.method]
        const args = parse(call.params, input.args) as readonly unknown[]
        const result = await call.invoke(d.engine, args)
        return parseResult(call.result, result, input.method)
      },
      [arpMethods.sessionOpen]: async (params) => {
        const input = parse(arpSessionOpenParams, params)
        await close(input.key)
        const session = await d.engine.openSession({
          key: input.key,
          cwd: input.cwd,
          sessionFile: input.sessionFile,
          posture: input.posture,
          model: input.model,
          thinking: input.thinking,
          ...(input.autoTitle === undefined ? {} : { autoTitle: input.autoTitle }),
        })
        const subscription = session.subscribe((event) => d.emit({ key: input.key, event }))
        sessions.set(input.key, { session, dispose: () => subscription.dispose() })
        return { sessionId: session.sessionId, sessionFile: session.sessionFile }
      },
      [arpMethods.sessionPage]: async (params) => {
        const input = parse(arpSessionPageParams, params)
        const held = sessions.get(input.key)
        if (held === undefined) throw new AppError(SystemErrorCode.notFound, `会话未打开：${input.key}`)
        return held.session.page(
          input.agentId,
          input.beforeTurnId,
          input.throughTurnId === undefined ? undefined : { throughTurnId: input.throughTurnId },
        )
      },
      [arpMethods.sessionSnapshot]: async (params) => {
        const input = parse(arpSessionOpenParams.pick({ key: true }), params)
        const held = sessions.get(input.key)
        if (held === undefined) throw new AppError(SystemErrorCode.notFound, `会话未打开：${input.key}`)
        return {
          state: held.session.state(),
          busy: held.session.isBusy(),
          queue: held.session.queue(),
          controls: held.session.controls(),
          interactions: held.session.interactions(),
        }
      },
      [arpMethods.sessionCall]: async (params) => {
        const input = parse(arpSessionCallParams, params)
        const call = arpSessionCallDispatch[input.method]
        const args = parse(call.params, input.args) as readonly unknown[]
        const held = sessions.get(input.key)
        if (held === undefined) throw new AppError(SystemErrorCode.notFound, `会话未打开：${input.key}`)
        const result = await call.invoke(held.session, args)
        return parseResult(call.result, result, input.method)
      },
      [arpMethods.sessionClose]: async (params) => {
        const input = parse(arpSessionOpenParams.pick({ key: true }), params)
        await close(input.key)
        return {}
      },
    },
    async dispose() {
      for (const login of logins.values()) login.abort()
      logins.clear()
      for (const tool of tools.values()) tool.dispose()
      tools.clear()
      await Promise.all([...sessions.keys()].map((key) => close(key)))
    },
  }
}
