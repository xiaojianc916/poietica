import { AppError, type Disposable, SystemErrorCode } from '@poietica/foundation'
import type { AgentEngine, EngineToolSpec } from '@poietica/runtime/contract'

export interface AgentToolRegistry {
  register(spec: EngineToolSpec): void
  registerDynamic(spec: EngineToolSpec): Disposable
}

const TOOL_NAME = /^[a-z][a-z0-9_]{2,63}$/

export function createAgentToolRegistry(
  engine: AgentEngine,
  moduleId: string,
  isFrozen: () => boolean,
): AgentToolRegistry {
  return {
    register(spec) {
      if (isFrozen()) {
        throw new AppError(SystemErrorCode.conflict, `${moduleId} 在 setup 之后注册工具 ${spec.name}：工具集已冻结`)
      }
      if (!TOOL_NAME.test(spec.name)) {
        throw new AppError(SystemErrorCode.invalidParams, `工具名不合法：${spec.name}（只能用小写字母、数字、下划线）`)
      }
      engine.registerTool(spec)
    },
    registerDynamic(spec) {
      if (!TOOL_NAME.test(spec.name)) {
        throw new AppError(SystemErrorCode.invalidParams, `工具名不合法：${spec.name}（只能用小写字母、数字、下划线）`)
      }
      return engine.registerDynamicTool(spec)
    },
  }
}
