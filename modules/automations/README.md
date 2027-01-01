# @poietica/automations

按 cron 或一次性时间，在指定工作区无人值守地发起对话，并记录结局与提醒。

## 职责

- `core` 用 SQLite 的 `automations_automations`、`automations_runs` 保存任务、下次运行时间、派发台账与运行历史。
- `cron`、`at`、`schedule.rule` 三者至多存在一种，都带 IANA 时区；校验区分 `unreadable`、`never_runs`、`too_frequent`、`time_zone`、`in_past`、`conflict`。
- `schedule.rule` 承载自定义重复（每 N 分钟/小时/天/周/月/年，含星期、月日、月份）；`cron` 只承载 cron 计划，两者互斥，规则计划不写 `cron`。
- 有限次与截止：`maxRuns` 限制成功派发次数，`endAt` 之后不再排程，达到任一条件即停用；agent 工具的 `recurring=false` 默认只跑一次，`endAt` 用带时差的 ISO 8601。
- 调度器按仓库中的最早唤醒时刻（含重试与认领过期）重排单次定时器，任务增删改、启停与结算都会立即重排；超过 `2^31-1` 毫秒的等待分段重排，不提前触发。SQLite 事务原子认领，同一窗口只派发一次；超过 10 分钟未结算的认领作为崩溃残留回收；启动时释放上一进程的认领并修复中断的运行。
- 错过窗口：从未派发过的一次性任务在 `catchUp` 开启时补跑一次后停用，已派发或 `catchUp` 关闭时记 `skipped` 并停用；周期任务按 `catchUp` 补跑或记 `skipped`；上一次未结束时跳过。
- 派发失败按 30 秒起、15 分钟封顶、最多 5 次退避重试；重试沿用同一 `runId` 与同一条对话。
- 全库最多保留 20 条任务定义，所有状态都占名额，删除才释放。
- 任务在创建与更新时必须绑定存在的本地工作区；工作区不存在、目录丢失或指向工作树时返回 `automations.invalid_workspace`。已有任务在运行前工作区失效时，本次运行记 `failed`，不创建对话，任务保持启用并在下次计划时刻重试。
- 运行时经 `ConversationServiceToken` 新建或续用对话，带入工作区、`posture`、`model`、`thinking`。每次运行有独立的 `timeoutSeconds`（缺省 600 秒，30-86400 秒，0 表示不限时），从触发开始按墙钟计时，等待批准也计入时限，修改时限会立即作用于进行中的运行。
- 每次派发以 `<runId>:<attempts>` 作为提交的 `clientTurnId`；回合结束、提交失败与取消都按该标识归属，只结算或取消本次运行，不触碰同对话里的其他回合。对话回到 idle 且超过 5 分钟未收到结束事件时，运行按孤儿失败回收并释放运行位。线程或工作区删除时清理关联。
- 回合成功完成时经 `ConversationService.finalReply` 读取该回合最后工具与思考之后的尾部助手文本；模型未调用 `automation_report` 时自动截取至 500 字作为运行摘要，已汇报的摘要与关注标记保持优先，读取失败只记日志并照常收口。
- `notice.ts` 判定通知：`never` 从不，`attention` 只在失败、等批准或 agent 标记关注时，`always` 另含成功；界面只把结果转成系统通知。
- 向 agent 注册九个 `automation_*` 工具；运行中的对话不能管理任务，但可以 `automation_pause_self` 停掉自己的后续排程。

## 子入口

| 入口                                                                    | 内容                                                              |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `contract`                                                              | 任务、草稿、补丁、运行与提醒的 zod 实体；10 个方法与 3 条通知     |
| `core`                                                                  | 迁移与仓库、计划计算、调度器、运行器、通知判定、RPC 与 agent 工具 |
| `ui`（含 `./ui/session`、`./ui/editor`、`./ui/tool-card`、`./ui/view`） | 自动化列表与编辑面、运行历史、定时任务工具卡、视图模型与会话      |

## 对外接口

10 个方法覆盖任务增删改查、启停、立即运行、取消运行、运行历史与计划预览；通知为 `automations.changed`、`automations.runUpdated`、`automations.attention`。

## 边界

删除任务先取消正在进行的运行，但保留它创建过的对话；执行由 conversation 负责，本功能只触发、等待、取消与记录。
