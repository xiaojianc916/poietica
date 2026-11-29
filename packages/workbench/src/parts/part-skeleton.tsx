import type { ReactNode } from 'react'

/**
 * 懒加载贡献的兜底占位。外壳不认识任何功能，所以只占一个盒子，**不画任何颜色**。
 *
 * 颜色只能是所在格子的地色（主内容区的 #181818、侧栏的 `--ui-sidebar`、标题栏的 `--ui-chrome`……），
 * 而外壳不知道自己在哪一格 —— 画任何颜色都会和功能加载后的底色对不上。
 * 以前用 `--ui-muted` 40% 叠在 #181818 上兑出 #212121，首开懒加载的「代码审查」会先闪一下那块灰；
 * 透明则是「加载后是什么色现在就显什么色」，按构造不会错，也不需要每个落点各自记得声明。
 */
export function PartSkeleton(): ReactNode {
  return <div aria-hidden="true" className="workbench__skeleton" data-workbench-part="skeleton" />
}
