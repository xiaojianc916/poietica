# 设计规范（nsh 客户端）

Poietica 的客户端是 nsh 原生应用。界面代码位于 `features/<id>/src/ui-nsh/`，外壳位于 `packages/workbench/src/nsh/`，通用原语与令牌读取位于 `packages/design-system/src/nsh/`（唯一导出 `@poietica/design-system/nsh`）。设计系统不依赖功能包、不调用 RPC，数据经 props 传入，动作经回调传出。

## 令牌

- 主题令牌位于 `apps/desktop/nsh.json` 的 `theme.cssVars` 与 `packages/design-system/src/nsh/theme/tokens.generated.ts`，通过 `color`、`css`、`points`、`raw`、`shadow` 读取。
- 主题差异只放在令牌层；`ui-nsh` 组件不写硬编码颜色或 `colorScheme()` 分支，按角色读取令牌。
- 1 个设备像素的细线使用 `hairline()`（`1 / pixelRatio()`）。nsh 按设备像素取整布局长度，直接写 `1` 在 1.5 DPR 下会画成 2 个物理像素，卡片边框与分隔线统一例外使用 `hairline()`。
- 令牌生成器为 `tooling/nsh/tokens.ts`，其读取的 `packages/design-system/src/tokens/*.css` 在旧界面清理时已删除；修改令牌前需先恢复来源，相关待决见 `docs/refactor-log.md`。

## 组件

| 角色                              | 导出                                                                                                             |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 按钮与输入                        | `Button`、`TextField`、`Switch`、`Segmented`、`StateDot`                                                         |
| 浮层                              | `AppDialog`、`ConfirmDialog`、`AppMenu`、`AppMenuItem`、`AppMenuSeparator`、`Tooltip`                            |
| 设置页                            | `SettingsContent`、`SettingsPage`、`SettingsGroup`、`SettingsRow`、`ToggleRow`、`SettingsSelect`                 |
| 标记与资产                        | `Icon`（nsh-icon Lucide 名称表）、`FileTypeMark`、`BrandMark`、`AgentFace`、`Banner`、`Page`、`ScrollArea`、`cn` |
| 外壳（`@poietica/workbench/nsh`） | `WindowShell`、`Dock`、`SettingsNavigation`                                                                      |

## 规则

1. 功能界面只组合设计系统原语、令牌与 nsh 基础组件；被两个以上功能共用且不认识业务的界面沉淀到 `packages/design-system/src/nsh/`。
2. 组件函数只在首帧执行一次。会随信号变化的值传取值函数或信号，并在 JSX 中求值，不提前读成局部常量或 props 快照；令牌颜色通过函数每次现取，不在模块顶层缓存。
3. 列表使用 `Each` + `key`；`Each` 与 `If` 是全局标识符，无需且不能 import。条件渲染的 `when` 直接传对象或布尔表达式，避免泛型被推断为 boolean。
4. 设置页骨架使用 `SettingsContent` / `SettingsPage` / `SettingsGroup` / `SettingsRow` / `ToggleRow`，不自行绘制行高、卡框与分隔线。
5. 放在输入卡等 `overflow: hidden` 容器内的弹层使用 `Popover` / `Menu` / `Overlay` 等 nsh 浮层原语，不使用绝对定位放在容器内部。
6. 界面文案、图标与几何以迁移前的原版实现及已确认截图为基准；视觉与文案改动需用户确认。中文日期与相对时间自行格式化，避免 `Intl.RelativeTimeFormat` / `toLocaleString` 跟随应用语言输出英文。
7. 界面状态由 `AppData` 与功能 session 持有；组件不直接拼接 RPC 方法名。客户端界面测试放在 `apps/desktop/*.test.tsx`，由 `bun run nsh:test` 运行。
