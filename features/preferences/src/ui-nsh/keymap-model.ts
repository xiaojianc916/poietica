/* 快捷键表项的纯数据形状：NSH 页面与应用装配共用，保持无运行时依赖，Bun 测试可以直接引用。 */
export interface KeymapCommand {
  readonly id: string
  readonly title: string
  readonly category: string
  readonly defaultKey: string | null
}
