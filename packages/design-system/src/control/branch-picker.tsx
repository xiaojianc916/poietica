import './branch-picker.css'

import { Check, ChevronDown, GitBranch, Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { focusOnMount } from '../focus-on-mount'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu'

/*
 * 当前工作目录检出的分支，以及换一个。站在项目胶囊右侧、同一条上下文栏里的第二枚 chip：
 * 项目说「在哪」，分支说「在哪条线上」；不是 git 仓库时整个不存在（上游不交 props 就不渲染）。
 * 弹层沿用项目选择器的解剖：搜索在顶、名单在中、动作在底；创建不开第二层对话框 —— 搜索框就是
 * 命名框，匹配不到已有分支时底部动作变成「创建并检出」（Zed 的分支选择器同形状）。
 * 这一层不认识 IPC 也不持有仓库状态：快照、失败与忙碌都从 props 进来，动作从回调出去；
 * 组件唯一自有的决定是「应用了才合上弹层」，失败由应用级通知管线呈现。
 */

export interface GitBranchPickerProps {
  /** 当前检出的分支；HEAD 分离时为 null。 */
  readonly branch: string | null
  /** HEAD 分离时所在提交的短号；在分支上时为 null。 */
  readonly detachedAt: string | null
  /** 本地分支，按最近提交排序。 */
  readonly branches: readonly string[]
  /** 有一次切换或创建还在路上。 */
  readonly busy: boolean
  readonly onSwitch: (branch: string) => Promise<boolean>
  readonly onCreate: (branch: string) => Promise<boolean>
  /** 弹层每次打开时刷新快照：分支可能刚在终端里被人动过。 */
  readonly onRefresh: () => void
  /** `row` 是占满一行的触发器（状态面板）；默认是输入框旁那枚 chip。 */
  readonly variant?: 'default' | 'row'
}

function matchingBranches(branches: readonly string[], query: string): readonly string[] {
  const needle = query.trim().toLowerCase()

  if (needle.length === 0) {
    return branches
  }

  return branches.filter((name) => name.toLowerCase().includes(needle))
}

export function GitBranchPicker({
  branch,
  branches,
  busy,
  detachedAt,
  onCreate,
  onRefresh,
  onSwitch,
  variant = 'default',
}: GitBranchPickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const matches = matchingBranches(branches, query)
  const draft = query.trim()

  /* 敲进来的名字还不存在，才谈得上创建；重名让 git 拒绝一次不如不给入口。 */
  const creatable = draft.length > 0 && !branches.includes(draft)

  const label = branch ?? (detachedAt === null ? '' : `分离于 ${detachedAt}`)

  const settle = (applied: boolean) => {
    if (applied) {
      setOpen(false)
    }
  }

  return (
    <div className="git-branch-picker" data-variant={variant === 'row' ? 'row' : undefined}>
      <DropdownMenu
        modal={false}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen)
          setQuery('')

          if (nextOpen) {
            onRefresh()
          }
        }}
        open={open}
      >
        <DropdownMenuTrigger aria-label="切换分支" className="git-branch-picker__trigger">
          <GitBranch aria-hidden="true" />

          <span className="git-branch-picker__name">{label}</span>

          {/* row 是状态卡里那一行：右侧的箭头说「点它可以换一条」，与其它下拉行同一个落点。 */}
          {variant === 'row' ? <ChevronDown aria-hidden="true" className="git-branch-picker__chevron" /> : null}
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="start"
          className="git-branch-picker__menu"
          data-assistant-skin
          side="bottom"
          sideOffset={4}
        >
          {/* 搜索兼命名。按键不上冒，Escape 除外 —— 关弹层是它本来的事。 */}
          <div className="git-branch-picker__field">
            <Search aria-hidden="true" />

            <input
              aria-label="搜索或新建分支"
              className="git-branch-picker__search"
              onChange={(event) => {
                setQuery(event.target.value)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') {
                  event.stopPropagation()
                }
              }}
              placeholder="搜索或新建分支…"
              ref={focusOnMount}
              type="search"
              value={query}
            />
          </div>

          <div className="git-branch-picker__list">
            {matches.map((name) => {
              const selected = name === branch

              return (
                <DropdownMenuItem
                  className="git-branch-picker__item"
                  closeOnClick={false}
                  data-current={selected ? 'true' : undefined}
                  disabled={busy}
                  key={name}
                  onClick={() => {
                    if (selected) {
                      setOpen(false)

                      return
                    }

                    void onSwitch(name).then(settle)
                  }}
                >
                  <GitBranch aria-hidden="true" />

                  <span className="git-branch-picker__item-name">{name}</span>

                  {selected ? <Check aria-hidden="true" className="git-branch-picker__check" /> : null}
                </DropdownMenuItem>
              )
            })}

            {matches.length === 0 && !creatable ? <p className="git-branch-picker__none">没有匹配的分支。</p> : null}
          </div>

          <DropdownMenuSeparator className="git-branch-picker__separator" />

          <DropdownMenuItem
            className="git-branch-picker__item"
            closeOnClick={false}
            disabled={!creatable || busy}
            onClick={() => {
              void onCreate(draft).then(settle)
            }}
          >
            <Plus aria-hidden="true" />

            <span className="git-branch-picker__item-name">
              {creatable ? `创建并检出「${draft}」` : '创建并检出新分支…'}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
