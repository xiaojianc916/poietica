import type { z } from 'zod'

export type Owner = 'core' | 'host'
export type Caller = 'ui' | 'core' | 'host'

export interface MethodDef<
  N extends string = string,
  P extends z.ZodType = z.ZodType,
  R extends z.ZodType = z.ZodType,
> {
  readonly kind: 'method'
  readonly name: N
  readonly owner: Owner
  readonly params: P
  readonly result: R
  readonly timeoutMs: number
  readonly description: string
  readonly callers?: readonly Caller[]
}
export interface NotificationDef<N extends string = string, P extends z.ZodType = z.ZodType> {
  readonly kind: 'notification'
  readonly name: N
  readonly owner: Owner
  readonly params: P
  readonly description: string
}

export function defineMethod<const N extends string, P extends z.ZodType, R extends z.ZodType>(d: {
  name: N
  owner: Owner
  params: P
  result: R
  timeoutMs?: number
  description: string
  callers?: readonly Caller[]
}): MethodDef<N, P, R> {
  return Object.freeze({ kind: 'method', timeoutMs: 30_000, ...d })
}
export function defineNotification<const N extends string, P extends z.ZodType>(d: {
  name: N
  owner: Owner
  params: P
  description: string
}): NotificationDef<N, P> {
  return Object.freeze({ kind: 'notification', ...d })
}

export function defineErrors<const NS extends string, const T extends Record<string, string>>(
  namespace: NS,
  messages: T,
): { readonly [K in keyof T & string]: `${NS}.${K}` } & { readonly __messages: Readonly<Record<string, string>> } {
  const codes: Record<string, string> = {}
  const all: Record<string, string> = {}
  for (const [k, msg] of Object.entries(messages)) {
    codes[k] = `${namespace}.${k}`
    all[`${namespace}.${k}`] = msg
  }
  return Object.freeze({ ...codes, __messages: Object.freeze(all) }) as never
}

export interface Contract<
  M extends readonly MethodDef[] = readonly MethodDef[],
  N extends readonly NotificationDef[] = readonly NotificationDef[],
> {
  readonly id: string
  readonly namespaces: readonly string[]
  readonly methods: M
  readonly notifications: N
  readonly errors: { readonly __messages: Readonly<Record<string, string>> }
}
export function defineContract<const C extends Contract>(c: C): C {
  return Object.freeze(c)
}
