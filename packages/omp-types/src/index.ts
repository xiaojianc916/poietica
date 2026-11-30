// omp 的公开类型出口：只有 `export type`，编译后不留下任何运行时代码。
// 业务与界面从这里拿 omp 的类型；实现仍然只能在 engine-omp 里 import。
// 有人 import 的才留在这里 —— omp 升级后要用新类型，先加回本文件再从消费方引用。

/* ask 的题组答复形状：engine-omp 折叠题组/表单时要用，从这里取而不是再写一条 deep import。 */
export type {
  ExtensionAskDialogResult,
  ExtensionAskDialogResultItem,
} from '@oh-my-pi/pi-coding-agent/extensibility/extensions/types'

// 工具载荷：按工具名各有其形，界面不再猜字段（见 tools.ts）。
export type {
  OmpEvalDetails,
  OmpEvalStatusEvent,
  OmpEvalToolInput,
  OmpGenericToolDetails,
  OmpMcpToolDetails,
  OmpTaskToolInput,
  OmpTodoItem,
  OmpTodoPhase,
  OmpToolContentBlock,
  OmpToolDetails,
  OmpToolDetailsOf,
  OmpToolInput,
  OmpToolInputOf,
  OmpToolName,
  OmpToolOutput,
  OmpToolOutputOf,
} from './tools'
