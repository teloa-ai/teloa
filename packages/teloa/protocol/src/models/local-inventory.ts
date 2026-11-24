import { z } from 'zod'

export const defaultOllamaOrigin = 'http://127.0.0.1:11434'
// The model service receives fixed native API paths. Credentials are configured separately.
export function ollamaOrigin(value: string): string | null {
  if (value !== value.trim() || !/^https?:\/\/[^/\\?#@\s]+\/?$/iu.test(value)) return null
  try {
    const url = new URL(value)
    if (!url.hostname || url.username || url.password || url.port === '0') return null
    return url.origin
  } catch {
    return null
  }
}
export function isLoopbackModelOrigin(address: string) {
  const host = new URL(address).hostname
  return host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/u.test(host)
}
export const modelOrigin = z
  .string()
  .max(256)
  .refine((value) => ollamaOrigin(value) !== null)
export const modelSourceEdit = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  address: modelOrigin.nullable(),
})
export interface LocalModelSource {
  revision: number
  address: string
  custom: boolean
}
export const installedModelName = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/u)
export const localModelPageSize = 24
export const localModelPage = z.strictObject({
  version: z.string().min(1).max(64),
  nodeMemory: z.strictObject({ bytes: z.int().positive(), unified: z.boolean() }).nullable(),
  models: z
    .array(
      z.strictObject({
        name: installedModelName,
        bytes: z.int().nonnegative(),
        digest: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        parameterSize: z.string().max(64).nullable(),
        quantization: z.string().max(64).nullable(),
        loaded: z.boolean().nullable(),
        contextLength: z.int().positive().nullable(),
      }),
    )
    .max(localModelPageSize),
  next: installedModelName.nullable(),
})
export type LocalModelPage = z.infer<typeof localModelPage>
