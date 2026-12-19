# @poietica/design-system

nsh 客户端设计系统：基础原语与令牌读取，唯一导出 `@poietica/design-system`。

- 设计规范与组件规则见 [docs/design/README.md](../../docs/design/README.md)。
- 令牌只在 `apps/desktop/theme.json` 定义（`nsh.json` 的 `theme` 指向），通过 `nsh` 的 `token()` 与 Tailwind 令牌类读取；阴影使用 `tailwind.shadow` 的 `shadow-*` 类；1 像素细线通过 `hairline` 读取。
- 内容：按钮与图标按钮、输入框、开关、分段、状态点、对话框、确认框、菜单、提示、设置页原语、页面与滚动区、图标、文件类型标记、品牌标记、Agent 头像。
- 原语包装 `nsh/base` 的 `Switch`、`Tabs`、`Collapsible`、`Select`、`Dialog`、`Menu`、`Tooltip`、`Scroll` 等组件；约束：不依赖功能包、不调用 RPC；只经 props 接收数据与回调；主题差异留在令牌层，组件不写硬编码颜色。
