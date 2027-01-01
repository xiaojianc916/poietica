# @poietica/domain-workspace

工作区元数据、文件浏览、检查点快照与工作树能力。子入口：`contract`（workspaces / worktrees / files / checkpoints）、`services`（工作区、工作树与检查点服务令牌）、`core`（三个 Core 模块与 DSH 移植的 Git 工作树服务）、`testing`（测试用检查点模块）、`ui` 及文件面板子入口。Conversation 决定何时 capture 与何时创建/恢复/清理工作树，Workspace 决定如何 capture 与执行 Git 工作树操作；Workspace 不 import Conversation。
