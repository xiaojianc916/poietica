import { createGit, parseNulList } from '@poietica/git'
import type { FilesGit } from './service'

const NUL = '\u0000'

export function createFilesGit(onError: (what: string, cause: unknown) => void): FilesGit {
  return {
    async ignored(root, candidates) {
      if (candidates.length === 0) return new Set()
      try {
        const result = await createGit({ cwd: root }).run(['check-ignore', '--stdin', '-z'], {
          input: candidates.join(NUL),
          okExitCodes: [0, 1, 128],
          timeoutMs: 10_000,
        })
        return result.exitCode === 0 ? new Set(parseNulList(result.stdout)) : new Set()
      } catch (cause: unknown) {
        onError('check-ignore', cause)
        return new Set()
      }
    },
    async files(root) {
      try {
        const result = await createGit({ cwd: root }).run(
          ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
          {
            okExitCodes: [0, 128],
            timeoutMs: 20_000,
          },
        )
        if (result.exitCode !== 0) return null
        const files = parseNulList(result.stdout)
        if (result.stdoutTruncated) files.pop()
        return [...new Set(files)]
      } catch (cause: unknown) {
        onError('ls-files', cause)
        return null
      }
    },
  }
}
