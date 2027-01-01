# same-layer.json

`same-layer.json` 列出同层包之间允许的依赖边。`config.cjs` 的 `layer-order` 规则默认禁止依赖同层或更高层的包，加载配置时校验每条白名单的两端层号相同，跨层边写入会直接报错。

| 边                    | 层  | 理由                       |
| --------------------- | --- | -------------------------- |
| git → process         | L2  | git 经 process 起子进程    |
| runtime → process     | L2  | runtime 管理进程与资源约束 |
| core-kernel → testing | L3  | 内核测试使用测试工具       |
| engine-omp → testing  | L3  | 引擎端口测试使用测试工具   |
