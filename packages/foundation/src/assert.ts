export class InvariantError extends Error {
  override readonly name = 'InvariantError'
}

export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InvariantError(message)
}

export function assertNever(value: never, message = '不应到达的分支'): never {
  throw new InvariantError(`${message}：${String(value as unknown)}`)
}
