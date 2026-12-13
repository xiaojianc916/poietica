/** 拼接 class：只保留非空项（nsh 的 class 不支持 tailwind-merge，组件不做冲突消解）。 */
export function cn(...values: readonly (string | false | null | undefined)[]): string {
  return values.filter((value): value is string => typeof value === 'string' && value.length > 0).join(' ')
}
