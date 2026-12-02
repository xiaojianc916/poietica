import type { GitBranchPickerProps } from '@poietica/design-system'
import { defineContributionPoint } from '@poietica/ui-kernel'
import { type ComponentType, createContext, type ReactNode, useContext } from 'react'

/*
 * 状态面板「Git 工具」那一格读的那一份事实，以及「谁来提供它」。
 *
 * 定义在对话包的 ui-api 而不是 ui：这一格有两个主人 —— 面板住在 conversation（它画的是任务
 * 浮层的排版），事实属于 review（它认识 git）。两个功能之间只能经 contract / core-api / ui-api
 * 协作，所以形状与投递口都住在这一格，review 往这里贡献一个 Provider，conversation 只把贡献
 * 套在树上。
 *
 * 缺席用 null / undefined 表达 —— 非 git 仓库、没装 git、还没读到，都是「这一区不画」，不是
 * 一个假的 0。干净仓库仍是一份在场的事实（状态面板据此决定不挂载，但分支 / 上游仍可读）；
 * 面板只在 added + removed > 0 时展示 Git 工具，干净仓库不单独撑起状态面板。
 */
export interface WorkspaceGitStatus {
  /** 当前检出的分支；HEAD 分离时为 null。 */
  readonly branch: string | null
  /** HEAD 分离时所在提交的短号；在分支上时为 null。 */
  readonly detachedAt: string | null
  /**
   * 相对 HEAD 的新增 / 删除行数。
   *
   * **不是可空的**：这一份事实只在「仓库读到了」时才存在（见 WorkspaceGitFacts 的闸门），
   * 所以干净仓库就是 0 —— 那两个数要么是事实，要么整份事实都不在。写成可空就会让「不知道」
   * 与「没改」在屏幕上长得一样（都是 +0 -0），产品负责人 2026-10-07 点出的正是这一处。
   */
  readonly added: number
  readonly removed: number
  /** 有改动的文件数（更改行 hover 之外还用得上）。 */
  readonly dirtyFileCount: number
  /** 上游分支名；没有上游为 null。 */
  readonly upstream: string | null
  /** 领先/落后上游的提交数。 */
  readonly ahead: number
  readonly behind: number
  /** 本地 HEAD 相对上游的逐行增删；没有上游时为 null。 */
  readonly upstreamStat: { readonly added: number; readonly removed: number } | null
  /** 本地分支名单，按最近提交排序。 */
  readonly branches: readonly string[]
  /** 有一次切换或创建还在路上。 */
  readonly busy: boolean
  /** 弹层每次打开时刷新快照。 */
  readonly onRefresh: () => void
}

/**
 * 状态卡「最近一次文件修改」的一行：工作区里这一个文件的加减行数。
 * 与 status 的合计同出一份读数，所以卡片上每一行的和就是胶囊里的 +N -M。
 */
export interface WorkspaceGitFile {
  readonly path: string
  readonly added: number
  readonly removed: number
}

/** 提交卡：分支、提交信息、包含未暂存与三条动作。宿主只给一个“办完了”的出口。 */
export interface WorkspaceGitCommitPanelProps {
  readonly onDone: () => void
}

/**
 * 面板那一格要的整副事实：正文那两行读 status，分支那一行读 picker，文件清单读 files。
 *
 * 两者同出一份快照：分支与改动数是同一次读到的，不会出现「分支已经切了、数字还是上一个
 * 分支的」。
 */
export interface WorkspaceGitFacts {
  readonly status: WorkspaceGitStatus
  /** 分支名单读不到时缺席：那一行退成只读的分支名（不画切换入口）。 */
  readonly picker?: GitBranchPickerProps | undefined
  /** 工作区里此刻有改动的文件，按 review 清单的次序。 */
  readonly files: readonly WorkspaceGitFile[]
  /** 点文件行在审查面打开这一份改动；没有 review 出口时缺席，行画成纯文本。 */
  readonly openFile?: ((path: string) => void) | undefined
  /** 「提交并推送」那张卡；由 review 实现，conversation 只负责在 Git 卡里换页。 */
  readonly commitPanel?: ComponentType<WorkspaceGitCommitPanelProps> | undefined
}

/**
 * 当前工作区的 git 事实。**没有 Provider 时是 null**，不是抛错：
 * 单测夹具、没装 review 功能的宿主都拿得到「这一格不存在」这个合法答案。
 */
export const workspaceGitContext = createContext<WorkspaceGitFacts | null>(null)

export function useWorkspaceGitFacts(): WorkspaceGitFacts | null {
  return useContext(workspaceGitContext)
}

/** 提供者：谁认识 git 谁来贡献（现在是 review）。与 composerProviders 同形。 */
export interface WorkspaceGitProviderItem {
  readonly id: string
  readonly order: number
  readonly component: ComponentType<{ readonly children: ReactNode }>
}
export const workspaceGitProviders = defineContributionPoint<WorkspaceGitProviderItem>(
  'conversation.workspaceGitProviders',
)
