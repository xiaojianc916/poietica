# @poietica/design-system

nsh 客户端设计系统：主题令牌读取与基础原语，唯一导出 `@poietica/design-system/nsh`。

- 设计规范与组件规则见 [docs/design/README.md](../../docs/design/README.md)。
- 令牌位于 `apps/desktop/nsh.json` 的 `theme.cssVars` 与 `src/nsh/theme/tokens.generated.ts`，通过 `color`、`css`、`points`、`raw`、`shadow`、`hairline` 读取。
- 内容：按钮、输入框、开关、分段、状态点、对话框、确认框、菜单、提示、设置页原语、页面与滚动区、图标、文件类型标记、品牌标记、Agent 头像。
- 约束：不依赖功能包、不调用 RPC；只经 props 接收数据与回调；主题差异留在令牌层，组件不写硬编码颜色。
