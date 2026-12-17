export function assistantFrameId(turn: string, message: number, block: number): string {
  return `${turn}.a${String(message)}.c${String(block)}`
}

export function interjectionFrameId(turn: string, ordinal: number): string {
  return `${turn}.u${String(ordinal)}`
}

export function extraFrameId(turn: string, message: number, block: number): string {
  return `${turn}.x${String(message)}.c${String(block)}`
}
