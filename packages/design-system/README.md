# @poietica/design-system

nsh 客户端设计系统：`nsh-ui` 之外的领域组件与重复组合，唯一导出 `@poietica/design-system`。

- 设计规范与组件规则见 [docs/design/README.md](../../docs/design/README.md)。
- 通用控件（`Button`、`Input`、`Textarea`、`Select`、`Dialog`、`AlertDialog`、`DropdownMenu`、`ContextMenu`、`Tabs`、`ToggleGroup`、`Switch`、`Checkbox`、`Slider`、`Toggle`、`Tooltip`、`Spinner`、`Progress`、`ScrollArea`、`Tree` 等）由官方 UI 库 `nsh-ui` 提供，功能与外壳直接导入。
- 令牌只在 `apps/desktop/theme.json` 定义（`nsh.json` 的 `theme` 指向），通过 `nsh` 的 `token()` 与 Tailwind 令牌类读取；阴影使用 `tailwind.shadow` 的 `shadow-*` 类；1 像素细线通过 `hairline` 读取。
- 本包内容：领域组件（`Icon`、`FileTypeMark`、`BrandMark`、`AgentFace`、`AgentLoader`、`MarkdownProse`）、重复组合（`Settings*`、`FileTree`、`TextField`、`StateDot`、`Banner`）、程序化文本菜单宿主（`ContextMenuHost`、`openContextMenu`、`textSelectionMenu`、`selectableAreaMenu`）与滚动条主题（`scrollbarTheme`、`appScrollbarTheme`）。
- 组合内部使用 `nsh-ui` 组件与 `nsh/base` 原语；约束：不依赖功能包、不调用 RPC；只经 props 接收数据与回调；主题差异留在令牌层，组件不写硬编码颜色。
