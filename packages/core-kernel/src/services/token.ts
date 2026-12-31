export interface ServiceToken<T> {
  readonly ownerModule: string
  readonly name: string
  readonly __type?: T
}

export function defineServiceToken<T>(ownerModule: string, name: string): ServiceToken<T> {
  return Object.freeze({ ownerModule, name }) as ServiceToken<T>
}
