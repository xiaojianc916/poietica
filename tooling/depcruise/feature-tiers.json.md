# feature-tiers.json

`modules/*` 之间的分级约束。`layers.json` 只给 `packages/*` 定层，功能之间除「经哪种子入口协作」外还约束方向：产品代码只能依赖级别严格更低的功能，任何子入口都计入，测试文件豁免。

同一张表对 Core、Runtime 与客户端生效，保证依赖方向一致；新功能用 `bun run new:feature <id> --tier <n>` 登记，缺省为 4。

| 级  | 功能                                                                                |
| --- | ----------------------------------------------------------------------------------- |
| 0   | system                                                                              |
| 1   | workspace                                                                           |
| 3   | conversation                                                                        |
| 4   | agent、insights、automations、browser、extensions、intelligent-ui、review、terminal |
