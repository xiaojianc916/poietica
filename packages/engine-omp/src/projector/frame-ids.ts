export function assistantFrameId(turn: string, message: number, block: number): string {
  return `${turn}.a${message}.c${block}`
}

export function interjectionFrameId(turn: string, ordinal: number): string {
  return `${turn}.u${ordinal}`
}

export function extraFrameId(turn: string, message: number, block: number): string {
  return `${turn}.x${message}.c${block}`
}
