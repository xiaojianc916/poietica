import type { BuiltinSkillSpec } from '@poietica/core-kernel'

export const BROWSER_SKILL_NAME = 'builtin-browser'

const DESCRIPTION = [
  "Operate Poietica's built-in browser (the visible browser panel in the app): open pages, read snapshots, click, type, press keys, scroll, wait and evaluate JavaScript.",
  'Use it when the user asks to use or control the built-in browser or the page shown inside the app; the omp browser eval API drives external Chromium instead.',
].join(' ')

export function browserSkill(): BuiltinSkillSpec {
  return {
    name: BROWSER_SKILL_NAME,
    description: DESCRIPTION,
    body: [
      '# 内置浏览器操作',
      '',
      'Poietica 的内置浏览器是右坞或整页里的 WebView 面板，用户能看到操作过程。`browser_*` 工具操作这个面板；omp 的 `browser` eval API 操作外部 Chromium，两者的页面、登录状态与标签页不互通。',
      '',
      '## 基本流程',
      '',
      '1. `browser_tabs` 查看已打开的标签页（tab id、标题、URL、是否加载中）。',
      '2. `browser_open` 打开地址：默认复用当前激活标签页；需要保留原页面时传 `newTab: true`，或传 `tabId` 指定已有标签页。首次操作会自动把浏览器面板显示出来。',
      '3. `browser_snapshot` 读取页面：返回标题、URL、正文文本与带引用的可交互元素（`@e1`、`@e2`…）。',
      '4. 用 `browser_click`、`browser_type`、`browser_press` 操作元素，目标使用最新快照里的 `ref`（如 `@e3`），也可以给 CSS `selector` 或可见文本 `text`。',
      '5. 操作后重新 `browser_snapshot` 确认结果；SPA 页面内容更新较慢时用 `browser_wait` 等待选择器、文本或 URL 出现。',
      '',
      '## 约定与限制',
      '',
      '- 引用（`@eN`）只对最近一次 `browser_snapshot` 有效；导航或重新快照后旧引用失效，操作前先取快照。',
      '- `browser_open` 与 `browser_navigate` 默认等待页面加载结束（最长 30 秒，可用 `timeoutMs` 调整）。',
      '- `browser_type` 默认先清空再输入（`clear: false` 为追加）；`submit: true` 提交表单或按回车。',
      '- 点击与输入优先使用可信输入（`sendInput`，事件 `isTrusted` 为 true）；不可用时退回 DOM 合成事件。只接受真实手势的控件可能无响应，可改用 `browser_eval` 直接操作 DOM 或派发事件。',
      '- 快照覆盖主文档与开放的 shadow DOM，不包含 iframe 内部。`<select>` 不能用 `browser_type` 填写，可用 `browser_eval` 设置 `value` 并触发 `change` 事件。',
      '- `alert` / `confirm` / `prompt` 会阻塞页面脚本，遇到时请用户手动处理。',
      '- 标签页在多个对话间共享，`tabId` 缺省指当前激活标签页；不要关闭不是自己打开的标签页。',
      '- `browser_eval` 在页面执行任意 JavaScript 并返回 JSON 值（支持表达式、语句与 `await`）；DOM 节点会被概括为标签、文本与截断的 HTML。',
      '',
      '## 示例',
      '',
      '- 打开并阅读：`browser_open { "url": "https://example.com" }` → `browser_snapshot {}`',
      '- 点击链接：`browser_click { "ref": "@e2" }` → `browser_snapshot {}`',
      '- 搜索：`browser_type { "ref": "@e1", "text": "关键词", "submit": true }` → `browser_wait { "selector": "#results" }` → `browser_snapshot {}`',
      "- 特殊控件：`browser_eval { \"code\": \"document.querySelector('select').value = 'cn'; document.querySelector('select').dispatchEvent(new Event('change', { bubbles: true }))\" }`",
      '',
    ].join('\n'),
  }
}
