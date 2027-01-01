# 设计规范（nsh 客户端）

Poietica 的客户端是 nsh 原生应用。界面代码位于 `modules/<id>/src/ui/`，外壳位于 `packages/ui/src/workbench/`。通用控件来自官方 UI 库 `nsh-ui`（依赖声明在 `apps/desktop/nsh.json`），功能与外壳直接导入 `nsh-ui`；`packages/ui/src/controls/`（导出 `@poietica/ui/controls`）只保留 `nsh-ui` 之外的领域组件与重复组合（见下节）。界面包不依赖功能包、不调用 RPC，数据经 props 传入，动作经回调传出。

## 令牌

- 主题令牌只在 `apps/desktop/theme.json` 定义（由 `apps/desktop/nsh.json` 的 `theme` 指向），是唯一来源。颜色与长度通过 `nsh` 的 `token()` 或 Tailwind 令牌类（`bg-primary`、`text-muted-foreground`、`rounded-(--radius)`、`h-(--cp-control)` 等）读取。
- 阴影令牌位于 `nsh.json` 的 `tailwind.shadow`，浅色与深色各一份（`sm` 与 `sm-dark`），使用 `shadow-* dark:shadow-*-dark` 类。
- 主题差异只放在令牌层；界面组件不写硬编码颜色、调色板类或 `colorScheme()` 分支，按角色读取令牌。`colorScheme()` 只用于 WebView 主题参数与按外观切换的图片资源。
- 1 个设备像素的细线使用 `hairline()`（`1 / pixelRatio()`）。nsh 按设备像素取整布局长度，直接写 `1` 在 1.5 DPR 下会画成 2 个物理像素，卡片边框与分隔线统一例外使用 `hairline()`。

## 对齐主轴

- 侧栏：内容外距 8、行高 32、行内左距 8、图标槽 16、行间距 8，由 `@poietica/ui/controls` 的 `SIDEBAR_ROW` 统一持有；标题栏侧栏开关与侧栏导航行共用这组几何，图标左缘与中心落在同一条主轴。
- 卡片摘要行与明细行共用内容内距与图标槽（如轮次变更卡：图标左缘 8、14 图标、6 间距，标签从 28 开始），摘要与明细不得各自另起缩进。

## 组件

| 角色                             | 导出                                                                                                                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 按钮与输入                       | `nsh-ui`：`Button`（含 `iconOnly`）、`Input`、`Textarea`、`InputGroup`、`Select`、`Slider`、`Switch`、`Checkbox`、`Toggle`、`ToggleGroup`、`Tabs`；设计系统：`TextField`（`outlined` / `bare`、多行、`leading`、右键编辑菜单）、`StateDot` |
| 浮层                             | `nsh-ui`：`Dialog`、`AlertDialog`、`DropdownMenu`、`ContextMenu`、`Tooltip`；设计系统：`textSelectionMenu` / `SELECTION_CONTEXT_MENU`（文本选区菜单）、`Banner`（瞬态进度横幅）                                                            |
| 设置页                           | `SettingsContent`、`SettingsPage`、`SettingsGroup`、`SettingsRow`、`ToggleRow`、`SettingsSelect`（内部使用 `nsh-ui` 的 `Switch` / `Select`）                                                                                               |
| 标记与资产                       | `Icon`（kubai-icons-nsh 线性图标名称表）、`FileTypeMark`、`BrandMark`、`AgentFace`、`AgentLoader`、`MarkdownProse`、`scrollbarTheme` / `appScrollbarTheme`                                                                                 |
| 树                               | `FileTree`（包装 `nsh-ui` 的 `Tree`）、`pathTreeRows`、`pathTreeItems`                                                                                                                                                                     |
| 外壳（`@poietica/ui/workbench`） | `WindowShell`、`Dock`（`nsh-ui` 的 `Tabs` / `DropdownMenu`）、`SettingsNavigation`（`nsh-ui` 的 `ScrollArea`）                                                                                                                             |

通用控件由 `nsh-ui` 承担，行为、键盘、无障碍与外观（含焦点环、禁用、弹层定位与动效）由库组件负责；`nsh-ui` 是 `nsh/base` 之上的官方封装，功能与外壳直接导入 `nsh-ui`，不另写同功能包装。`@poietica/ui/controls` 只保留 `nsh-ui` 不提供的部分：

- 领域组件：图标名称表 `Icon`、`FileTypeMark`、`BrandMark`、`AgentFace`、`AgentLoader`、`MarkdownProse`。
- 重复组合：设置页骨架与行（`Settings*`）、`FileTree` 行渲染（在 `nsh-ui` `Tree` 上叠加文件类型标记、工作区外观与尾随元素）、`TextField`（在 `nsh-ui` `Input` / `Textarea` 上补 `leading`、`bare` 与右键剪切/复制/粘贴/全选菜单）、`StateDot`（在 `nsh-ui` `Spinner` 上补状态圆点）、`Banner`（瞬态进度横幅，内部使用 `nsh-ui` `Spinner` / `Progress` / `Button`）。
- 文本选区菜单与滚动条主题：`textSelectionMenu`（`TextView` 的 `contextMenu` 与 `onContextMenuSelect` 接线）、`SELECTION_CONTEXT_MENU`（可选 `View` 的 `contextMenu`）与 `scrollbarTheme` / `appScrollbarTheme`（供 `List`、`Scroll` 使用）。右键菜单一律由 nsh 的 `contextMenu` 或 `Menu.popup` 提供，不另写菜单宿主。

功能界面直接引入 `nsh/base` 的范围限于 `nsh-ui` 未覆盖的复合组件与原语：`TextView`、`DiffView`、`Terminal`、`Popover`、`TitleBar`、`Toolbar`、`List`、`Scroll`、`Collapsible`、`DatePicker`（一次性任务日历的日历网格样式需要 `nsh/base` 专属属性）与富文本编辑器 API（`RichEditor`、`StarterKit`、`createRichEditor`、`defineExtension`、`command`、`focus`）；`nsh/base/plot` 的图表继续使用。坞标签条使用 `nsh-ui` 的 `Tabs` / `TabsList` / `TabsTrigger` / `TabsClose` 承担标签语义、关闭按钮与键盘导航。

官方组件的使用边界：

- 窗口标题栏使用 `nsh/base` 的 `TitleBar`，窗口保留系统标题栏按钮（`nsh.json` 的 `titleBar.style` 为 `hidden`，不设 `frame: none`）；`TitleBar` 负责拖动、双击与为系统按钮让位。
- 图表与热力图使用 `nsh/base/plot` 的 `Plot`、`Line`、`Grid`、`PlotAxis`、`Cell` 等图形，不手绘 Canvas 图表、坐标轴与悬停命中。
- Markdown 只由 `TextView` 渲染；流式回复传 `options={{ streaming: true }}`，不维护第二套 Markdown 解析或分段淡入渲染器。
- 日期使用 `nsh/base` 的 `Calendar` / `DatePicker`，时刻使用 `TimeField`；不手写日历网格、时刻列或滚动选择器。

## 规则

1. 功能界面只组合 `nsh-ui` 组件、设计系统领域组件 / 组合、令牌与 nsh 基础组件；`nsh-ui` 已提供的控件不另写包装，被两个以上功能共用且不认识业务的界面沉淀到 `packages/ui/src/controls/`。
2. 组件函数只在首帧执行一次。会随信号变化的值传取值函数或信号，并在 JSX 中求值，不提前读成局部常量或 props 快照；令牌颜色通过函数每次现取，不在模块顶层缓存。
3. 短列表使用 `Each` + `key`；`Each` 与 `If` 是全局标识符，无需且不能 import。条件渲染的 `when` 直接传对象或布尔表达式，避免泛型被推断为 boolean。
4. 可增长且拥有独立滚动区域的集合（对话时间线、侧栏会话列表、审查差异卡、文件树与变更树）使用 `List` + `keyExtractor` 或 `FileTree`（包装 `Tree`），行级状态存放在父层按 id 的 signal 中；页面级 `Scroll` 中的短区块保持 `Scroll`。
   4a. 标签条与视图切换使用 `nsh-ui` 的 `Tabs` / `TabsList` / `TabsTrigger` / `TabsContent`，少量互斥模式选择使用 `ToggleGroup` / `ToggleGroupItem`，不手写可切换的 `View` 行组。文件出现的位置使用 `FileTypeMark`，不使用通用 `FileText` 图标代替自身类型。
5. 设置页骨架使用 `SettingsContent` / `SettingsPage` / `SettingsGroup` / `SettingsRow` / `ToggleRow`，不自行绘制行高、卡框与分隔线。
6. 放在输入卡等 `overflow: hidden` 容器内的弹层使用 `nsh-ui` 的 `DropdownMenu` / `Select` 或 `Popover` / `Overlay` 等浮层原语，不使用绝对定位放在容器内部。
7. 命令与操作使用 `nsh-ui` 的 `Button`（图标按钮加 `iconOnly` 与 `accessibilityLabel`）承载焦点、键盘、禁用与无障碍；图标使用 `Icon` 组件，不使用文字字符或 emoji。`nsh-ui` 组件自带 `focus-visible` 焦点环；非控件的可聚焦视图（如分栏手柄）显式设置 `focusVisibleStyle`。
8. 动效使用 nsh 原生工具：状态变化用 `transition-*` 类或状态样式，展开收起用 `Collapsible` 的 `reveal`，布局变化用 `LayoutAnimation`，循环或逐帧动效用 `Animated` / `createMotion`，加载旋转用 `animate-spin motion-reduce:animate-none`，并遵守 `reduceMotion()` / `motion-reduce:`。
9. 界面图标与几何以迁移前的原版实现及已确认截图为基准；视觉改动需用户确认。界面文案按 `## 界面语言` 的术语与规则书写。中文日期与相对时间自行格式化，避免 `Intl.RelativeTimeFormat` / `toLocaleString` 跟随应用语言输出英文。
10. 界面状态由 `AppData` 与功能 session 持有；组件不直接拼接 RPC 方法名。客户端界面测试放在 `apps/desktop/*.test.tsx`，由 `bun run nsh:test` 运行。

## 界面语言

界面文案遵循 nsh 设计指南的 Interface language：一个对象一个词，短标签不带句末句号，确认弹窗只写新的信息，错误说明发生了什么与下一步。

| 概念             | 界面用词                             | 不用的说法             |
| ---------------- | ------------------------------------ | ---------------------- |
| 对话             | 对话                                 | 聊天                   |
| 工作区           | 工作区                               | 项目                   |
| 定时任务         | 定时任务（对象）、自动化（导航入口） | 任务、自动化任务       |
| 插件             | 插件（入口）、插件市场、已安装       | 扩展、插件商店、市场源 |
| 技能、MCP 服务器 | 技能、MCP 服务器                     | —                      |
| 归档             | 已归档                               | 存档                   |

- 目标与对象用名词（`工作区`、`设置`、`用量`），命令用动词（`删除`、`重命名`、`导出`），状态用形容词或短语（`运行中`、`已归档`、`等待审批`）。
- 「会话」只指引擎 Session（Session ID、会话文件、运行中的会话），不指界面上的一条对话。
- 按钮、菜单项、标签、占位符与空状态不带句末句号；说明、警告与错误的完整句子使用全角标点并带句号。
- 省略号统一为 `…`；占位符不带省略号；会打开浮层或还需要输入的命令带 `…`。
- 确认弹窗的标题写决定（`删除这条对话？`），正文只写新的范围、后果或恢复方式，动作是 `取消` 与结果动词（`删除`）。
- 错误说明发生了什么，必要时给出下一步；结果已经显示在界面上时不追加“成功”提示。

## 动效清单

| 变化                                      | 动效工具与令牌                                                                                                                                                                                                                                                                                         | 减弱动态效果                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| 侧栏、右坞展开/收起                       | `LayoutAnimation`，220ms，`cubic-bezier(0.2, 0, 0, 1)`                                                                                                                                                                                                                                                 | 直接切换                                      |
| 分栏拖拽                                  | `PanResponder` 直接跟随指针，无缓动                                                                                                                                                                                                                                                                    | 同样直接跟随                                  |
| 模型角色、供应商、添加供应商面板展开/收起 | `Collapsible` 的 `reveal` 弹簧（stiffness 400，damping 40）                                                                                                                                                                                                                                            | 直接展开/收起                                 |
| 开关切换                                  | 轨道颜色瞬时切换，滑块 `transition-transform` 140ms `ease-in-out`                                                                                                                                                                                                                                      | 直接切换                                      |
| 分段选择                                  | `nsh-ui` `ToggleGroup` / `Tabs` 的选中态与滑动指示器                                                                                                                                                                                                                                                   | 直接跳转                                      |
| 按钮与行悬停/按下                         | `transition-colors` 与 `hover:` / `active:` 状态样式；发送键按下缩放 0.96（140ms）                                                                                                                                                                                                                     | 保留颜色反馈，无缩放                          |
| 对话流式正文                              | `TextView` 的 `streaming` 选项按块保留与增量更新，只重建变化的块                                                                                                                                                                                                                                       | 同左                                          |
| 思考句切换与滚动                          | `Animated.parallel` 260ms `cubic-bezier(0.4, 0, 0.2, 1)` 上下滚入滚出，完成回调清退场句；宽度增长时横向回卷                                                                                                                                                                                            | 直接替换                                      |
| 标题扫光、加载旋转                        | `Animated.loop` 扫光 2s 线性；`animate-spin` 旋转                                                                                                                                                                                                                                                      | 停止动画，静态显示                            |
| 迷你地图脉冲与预览卡                      | `Animated.loop` 900ms 呼吸；轨道条 `scale` 过渡 140ms；预览卡由 `AnimatedValue.spring`（stiffness 484，damping 44）跟随，透明度 140ms 过渡                                                                                                                                                             | 停止脉冲，弹簧直接落位，卡片直接显隐          |
| 横幅进入/离开                             | `Animated.parallel` 160ms 上浮淡入，停留后 `Animated.delay` + `Animated.timing` 1000ms 淡出                                                                                                                                                                                                            | 直接显示与消失                                |
| 存储占用条                                | `Animated.timing` 420ms 缩放展开，按 `index × 90ms` 的 `delay` 依次入场                                                                                                                                                                                                                                | 直接铺满                                      |
| 浏览器 agent 驱动光效                     | `Shader` WGSL 叠加层铺满浏览器内容区（与右坞内容区同宽高），逐像素绘制染色、双色相、亮斑、双彗星、白色光泽与 Bayer 抖动像素；无点阵、无边缘细线与角落弧线；驱动状态 160ms / 320ms 指数淡入淡出；减弱动态效果冻结循环、保留静态光效                                                                     | 冻结循环，驱动仍淡入静态光效                  |
| 入口页吉祥物                              | Canvas 原生绘制，画布留出出血区显示完整彩带与撒花；角色引擎 rAF 驱动姿态、眼环弹簧、眨眼、注视与身体轻倾、自旋彩带、撒花与待机动作；点击自旋并带 nsh `AnimatedValue.spring` 按压回弹，自动巡演 3200ms 切换 `life` / `emotion` 表情，关闭巡演后 60s 回待机 02、180s 进睡眠 00，交互或指针移动经 01 唤醒 | 停止 rAF 与巡演、清除注视，只绘制一帧静态姿态 |
| 代理瓦片表情                              | Canvas 绘制；定时器切换离散表情与眨眼/张望，不逐帧运行 JS                                                                                                                                                                                                                                              | 停在基础表情                                  |
| 弹层（菜单、Popover、Dialog）             | `nsh-ui` 弹层组件与 `nsh/base` 浮层原语自身的显隐动画与定位                                                                                                                                                                                                                                            | 平台减弱动态效果规则                          |
| 上下文用量圆环                            | Canvas 在每次绘制时读取 `token()`，主题或用量变化触发重画                                                                                                                                                                                                                                              | 无动画                                        |
