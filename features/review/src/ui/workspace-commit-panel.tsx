import { useFeatureStore } from '@poietica/ui-kernel'
import { ArrowUp, Check, ChevronDown, GitBranch, GitCommitHorizontal, Sparkles, Upload } from 'lucide-react'
import type { ReviewStore } from './review-store'
import './workspace-commit-panel.css'

/*
 * 「提交并推送」那张卡（ZCode 的 CommitMenu）：分支与统计在头、提交信息与 ✨ 在正文、
 * 「包含未暂存的更改」一行、三条动作。它属于 review（提交与推送的事实主人），
 * 经 WorkspaceGitFacts.commitPanel 交给 conversation，在 Git 卡里就地把内容换掉。
 */
export function WorkspaceCommitPanel({ onDone, store }: { readonly onDone: () => void; readonly store: ReviewStore }) {
  const reading = useFeatureStore(store.store, (held) => held.reading)
  const draft = useFeatureStore(store.store, (held) => held.draft)
  const stageAll = useFeatureStore(store.store, (held) => held.stageAll)
  const busy = useFeatureStore(store.store, (held) => held.busy)

  if (reading.phase !== 'ready') {
    return null
  }

  const canCommit = !busy && reading.files.length > 0 && (stageAll || reading.staged.size > 0)

  return (
    <div className="workspace-commit-panel">
      <div className="workspace-commit-panel__head">
        <span className="workspace-commit-panel__branch">
          <GitBranch aria-hidden />
          <span>{reading.head ?? '分离 HEAD'}</span>
          <ChevronDown aria-hidden className="workspace-commit-panel__chevron" />
        </span>
        <span className="workspace-commit-panel__stats">
          <span className="workspace-commit-panel__added">+{grouped(reading.stat.added)}</span>
          <span className="workspace-commit-panel__removed">-{grouped(reading.stat.removed)}</span>
        </span>
      </div>

      <div className="workspace-commit-panel__editor">
        <textarea
          aria-label="提交信息"
          className="workspace-commit-panel__textarea"
          onChange={(event) => {
            store.setDraft(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              if (canCommit) {
                onDone()
                store.commit()
              }
              return
            }
            if (event.key !== 'Escape' && event.key !== 'Tab') {
              event.stopPropagation()
            }
          }}
          placeholder="提交信息（留空将自动生成）"
          rows={3}
          value={draft}
        />
        <button
          aria-label="自动生成提交信息"
          className="workspace-commit-panel__sparkle"
          onClick={() => {
            store.suggest()
          }}
          title="自动生成提交信息"
          type="button"
        >
          <Sparkles aria-hidden />
        </button>
      </div>

      <label className="workspace-commit-panel__stage">
        <input
          checked={stageAll}
          className="sr-only"
          onChange={(event) => {
            store.setStageAll(event.target.checked)
          }}
          type="checkbox"
        />
        <span aria-hidden className="workspace-commit-panel__check" data-checked={stageAll}>
          {stageAll ? <Check /> : null}
        </span>
        <span className="workspace-commit-panel__stage-label">包含未暂存的更改</span>
        <span className="workspace-commit-panel__count">{reading.files.length} 个文件</span>
      </label>

      <div className="workspace-commit-panel__rule" />

      <button
        className="workspace-commit-panel__action"
        disabled={!canCommit}
        onClick={() => {
          onDone()
          store.commit()
        }}
        type="button"
      >
        <GitCommitHorizontal aria-hidden />
        <span>提交</span>
        <kbd className="workspace-commit-panel__kbd">Ctrl+↵</kbd>
      </button>
      <button
        className="workspace-commit-panel__action"
        disabled={!canCommit}
        onClick={() => {
          onDone()
          store.commit(true)
        }}
        type="button"
      >
        <ArrowUp aria-hidden />
        <span>提交并推送</span>
      </button>
      <button
        className="workspace-commit-panel__action"
        disabled={busy}
        onClick={() => {
          onDone()
          store.push()
        }}
        type="button"
      >
        <Upload aria-hidden />
        <span>推送</span>
      </button>
    </div>
  )
}

function grouped(value: number): string {
  return value.toLocaleString('en-US')
}
