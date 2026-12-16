# @poietica/omp-types

omp 的公开类型门面（L1，仅 `export type`，编译后不留下运行时代码）：集中导出业务与界面需要的 omp 类型，并定义按工具名区分的工具载荷类型（`OmpToolInput` / `OmpToolDetails` / `OmpToolName` 与各工具的具体形状，未识别工具使用 generic 兜底）。

只有被引用到的类型才保留。实现只能在 `packages/engine-omp` 中 import `@oh-my-pi/*`。
