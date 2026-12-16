# @poietica/feature-composer

输入卡界面（nsh）：编辑器、模型与思考档位选择器、批准方式选择器、项目 / 分支选择器、加号面板、上下文用量与目标状态胶囊。

- 只有 `ui-nsh` 子入口：`index.ts` 导出 `Composer`、`ComposerPalette`、`ContextGauge`、`ModelPicker`、`PermissionPicker`、`WorkspacePicker`、`BranchPicker` 及控件模型（`controls.ts`）、记号模型（`prompt-chip-model.ts`）。
- 只依赖 `@poietica/design-system` 与 nsh 基础组件；会话数据、发话、草稿与状态由 `apps/desktop/src/app-data.ts` 与 `ThreadSession` 经 props 注入。
- 功能分级 2：不认识 conversation，输入卡由 `apps/desktop/src/app.tsx` 装配到入口页与对话页。
