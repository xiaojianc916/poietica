import { defineCoreModule } from '@poietica/core-kernel'
import { CheckpointServiceToken } from '@poietica/feature-checkpoints/core-api'
import {
  ConversationServiceToken,
  THREAD_REMOVED_TOPIC,
  TURN_FILE_CHANGED_TOPIC,
  threadRemovedPayload,
  turnFileChangedPayload,
} from '@poietica/feature-conversation/core-api'
import {
  WORKSPACE_REMOVED_TOPIC,
  WorkspacesServiceToken,
  workspaceRemovedPayload,
} from '@poietica/feature-workspaces/core-api'
import { AppError } from '@poietica/foundation'
import { createGit } from '@poietica/git'
import { reviewContract } from '../contract'
import { reviewErrors } from '../contract/errors'
import { migrations } from './migrations'
import { createGithubService, type GithubService } from './pr'
import { createTurnRewind } from './rewind'
import { createReviewService, type ReviewService } from './service'
import { createTurnFileLedger } from './turn-files'
import { createTurnFilesRepository } from './turn-files-repository'
import { createReviewWatcher, repositoryWatcher } from './watch'

export default defineCoreModule({
  id: 'review',
  contract: reviewContract,
  dependsOn: ['workspaces', 'conversation', 'checkpoints'],
  migrations,
  setup(ctx) {
    const workspaces = ctx.services.get(WorkspacesServiceToken)
    const conversation = ctx.services.get(ConversationServiceToken)
    const checkpoints = ctx.services.get(CheckpointServiceToken)
    const service: ReviewService = createReviewService({
      gitFor: (cwd) => createGit({ cwd }),
      logger: ctx.logger,
    })
    const github: GithubService = createGithubService({
      logger: ctx.logger,
      remotes: (cwd) =>
        createGit({ cwd })
          .run(['remote', '-v'], { okExitCodes: [0, 128], timeoutMs: 10_000 })
          .then((result) => (result.exitCode === 0 ? result.stdout : '')),
    })
    const watcher = createReviewWatcher({
      start: repositoryWatcher((error) => {
        ctx.logger.warn('repository watch failed', { error: String(error) })
      }),
      onChange: (workspaceId) => {
        ctx.rpc.emit('git.changed', { workspaceId })
      },
    })

    const pathOf = (workspaceId: string): string => workspaces.requireUsable(workspaceId).path

    const rewind = createTurnRewind({
      repo: createTurnFilesRepository(ctx.db),
      checkpoints,
      logger: ctx.logger,
      emitChanged: (threadId) => {
        ctx.rpc.emit('review.turnChangesChanged', { threadId })
      },
    })
    const ledger = createTurnFileLedger({
      rewind,
      logger: ctx.logger,
      workspaceIdOf: (threadId) => conversation.get(threadId)?.workspaceId ?? null,
      pathOf,
    })

    ctx.disposables.add({ dispose: () => watcher.dispose() })
    ctx.lifecycle.onShutdown(() => watcher.dispose())
    ctx.outboxHandlers.register(WORKSPACE_REMOVED_TOPIC, (payload) => {
      watcher.forget(workspaceRemovedPayload.parse(payload).workspaceId)
    })
    ctx.outboxHandlers.register(TURN_FILE_CHANGED_TOPIC, (payload) => {
      ledger.record(turnFileChangedPayload.parse(payload))
    })
    ctx.outboxHandlers.register(THREAD_REMOVED_TOPIC, (payload) => {
      rewind.forgetThread(threadRemovedPayload.parse(payload).threadId)
    })

    ctx.rpc.handle('git.status', (p) => service.status(pathOf(p.workspaceId)))
    ctx.rpc.handle('git.branches', (p) => service.branches(pathOf(p.workspaceId)))
    ctx.rpc.handle('git.switchBranch', (p) => service.switchBranch(pathOf(p.workspaceId), p.branch))
    ctx.rpc.handle('git.createBranch', (p) => service.createBranch(pathOf(p.workspaceId), p.branch, p.from ?? null))
    ctx.rpc.handle('git.review', (p) =>
      service.review(pathOf(p.workspaceId), p.base).then((files) => ({ files: [...files] })),
    )
    ctx.rpc.handle('git.filePatch', (p) =>
      service.filePatch(pathOf(p.workspaceId), p.path, p.base).then((patch) => ({ patch })),
    )
    ctx.rpc.handle('git.stage', (p) => service.stage(pathOf(p.workspaceId), p.paths))
    ctx.rpc.handle('git.unstage', (p) => service.unstage(pathOf(p.workspaceId), p.paths))
    ctx.rpc.handle('git.commit', (p) => service.commit(pathOf(p.workspaceId), p.message, p.stageAll))
    ctx.rpc.handle('git.push', (p) => service.push(pathOf(p.workspaceId)))
    ctx.rpc.handle('git.watch', (p) => {
      watcher.watch(p.workspaceId, pathOf(p.workspaceId))
      return {}
    })
    ctx.rpc.handle('github.availability', () => github.availability())
    ctx.rpc.handle('github.repository', (p) =>
      github.repository(pathOf(p.workspaceId)).then((repository) => ({ repository })),
    )
    ctx.rpc.handle('github.pullRequests', (p) =>
      github.pullRequests(pathOf(p.workspaceId), p.includeClosed ?? false).then((page) => ({
        repository: page.repository,
        pulls: [...page.pulls],
      })),
    )
    ctx.rpc.handle('github.issues', (p) =>
      github.issues(pathOf(p.workspaceId), p.includeClosed ?? false).then((page) => ({
        repository: page.repository,
        issues: [...page.issues],
      })),
    )
    ctx.rpc.handle('github.issue', (p) => github.issue(pathOf(p.workspaceId), p.number).then((issue) => ({ issue })))
    ctx.rpc.handle('github.issueComments', (p) =>
      github.issueComments(pathOf(p.workspaceId), p.number).then((comments) => ({ comments: [...comments] })),
    )
    ctx.rpc.handle('github.pullRequest', (p) =>
      github.pullRequest(pathOf(p.workspaceId), p.number).then((pull) => ({ pull })),
    )
    ctx.rpc.handle('github.comments', (p) =>
      github.comments(pathOf(p.workspaceId), p.number).then((comments) => ({ comments: [...comments] })),
    )
    ctx.rpc.handle('github.comment', (p) =>
      github.comment(pathOf(p.workspaceId), p.number, p.body).then((comment) => ({ comment })),
    )
    ctx.rpc.handle('github.setDraft', (p) => github.setDraft(pathOf(p.workspaceId), p.number, p.draft).then(() => ({})))
    ctx.rpc.handle('github.mergePullRequest', (p) =>
      github.merge(pathOf(p.workspaceId), p.number, p.method).then(() => ({})),
    )

    const rootOfThread = (threadId: string): string => {
      const thread = conversation.get(threadId)
      if (thread === null) {
        throw new AppError(reviewErrors.rewind_not_available, '这条对话已经不在了', { threadId })
      }
      return pathOf(thread.workspaceId)
    }
    ctx.rpc.handle('review.turnChanges', (p) => {
      const thread = conversation.get(p.threadId)
      if (thread === null) return { turns: [] }
      return rewind.list(p.threadId, pathOf(thread.workspaceId))
    })
    ctx.rpc.handle('review.previewTurnRewind', (p) => rewind.preview(p.threadId, p.turn, rootOfThread(p.threadId)))
    ctx.rpc.handle('review.applyTurnRewind', (p) => rewind.apply(p.threadId, p.turn, rootOfThread(p.threadId)))
    ctx.rpc.handle('review.turnFilePatch', (p) => rewind.patch(p.threadId, p.turn, rootOfThread(p.threadId), p.path))

    ctx.rpc.handle('git.unwatch', (p) => {
      watcher.unwatch(p.workspaceId)
      return {}
    })
  },
})
