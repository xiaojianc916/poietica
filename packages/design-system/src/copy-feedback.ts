import { announce, Clipboard, effect, signal } from 'nsh'

export interface CopyFeedback {
  readonly copied: () => boolean
  readonly copy: (text: string) => void
}

export function copyFeedback(durationMs = 1500, announcement = '已复制'): CopyFeedback {
  const copied = signal(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  effect(() => () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  })

  const copy = (text: string): void => {
    void Clipboard.writeText(text)
      .then((result) => {
        if (result === 'failed') return
        copied.set(true)
        announce(announcement)
        if (timer !== undefined) clearTimeout(timer)
        timer = setTimeout(() => {
          timer = undefined
          copied.set(false)
        }, durationMs)
      })
      .catch(() => undefined)
  }

  return { copied, copy }
}
