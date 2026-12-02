import { z } from 'zod'
import { createMaterial, fixedMaterialRef, materialCreationLookup } from './index.ts'

export const materialMessageOrigin = z
  .strictObject({
    kind: z.enum(['conversation', 'group']),
    parentId: z.uuid(),
    messageId: z.uuid(),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    start: z.int().nonnegative(),
    end: z.int().positive(),
  })
  .refine((v) => v.end > v.start)

export const captureMessageMaterial = z.strictObject({
  requestId: z.uuid(),
  title: createMaterial.shape.title,
  body: createMaterial.shape.body,
  origin: materialMessageOrigin,
  folder: z.uuid().nullable(),
  directoryRevision: z.int().nonnegative(),
})

export const materialMessageReceipt = z.discriminatedUnion('state', [
  materialCreationLookup.extend({ state: z.literal('missing') }),
  materialCreationLookup.extend({
    state: z.literal('received'),
    ...fixedMaterialRef.shape,
    version: z.literal(1),
  }),
])

export const savedMessageMaterial = fixedMaterialRef.extend({
  messageId: z.uuid(),
  version: z.literal(1),
  title: createMaterial.shape.title,
})

export type SavedMessageMaterial = z.infer<typeof savedMessageMaterial>

export type MaterialMessageOrigin = z.infer<typeof materialMessageOrigin>
export type CaptureMessageMaterial = z.infer<typeof captureMessageMaterial>
export function materialFromMessage({
  requestId,
  title,
  body,
  origin,
  folder,
  directoryRevision,
}: CaptureMessageMaterial) {
  return {
    requestId,
    title,
    body,
    format: 'text' as const,
    source: { kind: 'authored' as const, message: origin },
    destination: { folder, directoryRevision },
  }
}
export type OriginalMaterialMessage = Pick<
  MaterialMessageOrigin,
  'kind' | 'parentId' | 'messageId' | 'digest'
> & {
  body: string
  createdAt: string
}
