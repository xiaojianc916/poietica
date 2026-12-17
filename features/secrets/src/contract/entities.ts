import { z } from 'zod'

export const SecretNamespace = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
export const SecretKey = z.string().min(1).max(256)
export const SecretValue = z.string().min(1).max(16_384)

export type SecretNamespace = z.infer<typeof SecretNamespace>
