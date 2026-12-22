type LoaderFrame = (now: number) => boolean

const frames = new Set<LoaderFrame>()
let pending = 0

function pump(now: number): void {
  pending = 0
  for (const frame of [...frames]) {
    if (!frame(now)) frames.delete(frame)
  }
  if (frames.size > 0) pending = requestAnimationFrame(pump)
}

export function registerLoaderFrame(frame: LoaderFrame): void {
  frames.add(frame)
  if (pending === 0) pending = requestAnimationFrame(pump)
}

export function unregisterLoaderFrame(frame: LoaderFrame): void {
  frames.delete(frame)
  if (frames.size === 0 && pending !== 0) {
    cancelAnimationFrame(pending)
    pending = 0
  }
}
