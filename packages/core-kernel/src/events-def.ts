export interface CoreEvent<T> {
  readonly ownerModule: string
  readonly name: string
  readonly __payload?: T
}

export function defineCoreEvent<T>(ownerModule: string, name: string): CoreEvent<T> {
  return Object.freeze({ ownerModule, name })
}
