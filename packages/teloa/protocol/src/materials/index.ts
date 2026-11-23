import { z } from 'zod'

export const materialId = z.uuid()
export const materialFormat = z.enum(['markdown', 'text'])
export const materialContent = z
  .string()
  .min(1)
  .max(512000)
  .refine(
    (v) =>
      v.trim().length > 0 &&
      !v.includes('\0') &&
      v === new TextDecoder('utf-8', { ignoreBOM: true }).decode(new TextEncoder().encode(v)),
  )
const content = {
  title: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .refine((v) => !v.includes('\0')),
  format: materialFormat,
  body: materialContent,
}
export const createMaterial = z.strictObject({
  requestId: z.uuid(),
  ...content,
  source: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('authored') }),
    z.strictObject({
      kind: z.literal('file-import'),
      name: z
        .string()
        .min(1)
        .max(240)
        .regex(/^[^/\\]+\.(?:md|txt)$/i)
        .refine((v) => Array.from(v).every((c) => c.charCodeAt(0) >= 32)),
    }),
  ]),
})
export const reviseMaterial = z.strictObject({
  requestId: z.uuid(),
  expectedVersion: z.int().positive(),
  ...content,
})
export const materialDistribution = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  allowed: z.boolean(),
})
export const materialTeamUse = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  use: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('follow'), searchable: z.boolean() }),
    z.strictObject({
      mode: z.literal('fixed'),
      version: z.int().positive(),
      searchable: z.boolean(),
    }),
    z.strictObject({ mode: z.literal('remove') }),
  ]),
})
export type CreateMaterial = z.infer<typeof createMaterial>
export type ReviseMaterial = z.infer<typeof reviseMaterial>
export type MaterialDistribution = z.infer<typeof materialDistribution>
export type MaterialTeamUse = z.infer<typeof materialTeamUse>
export interface MaterialVersion {
  documentId: string
  version: number
  title: string
  format: z.infer<typeof materialFormat>
  digest: string
  bytes: number
  createdAt: string
  distributable: boolean
  distributionRevision: number
}
export interface MaterialDocument {
  id: string
  source: CreateMaterial['source']
  latest: MaterialVersion
}
export interface MaterialUse {
  teamId: string
  version: number | null
  active: boolean
  searchable: boolean
  revision: number
}
