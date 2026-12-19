export interface KeymapCommand {
  readonly id: string
  readonly title: string
  readonly category: string
  readonly defaultKey: string | null
}
