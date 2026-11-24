import { z } from 'zod'
import { createMaterial } from './index.ts'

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

export type MaterialMessageOrigin = z.infer<typeof materialMessageOrigin>
export type CaptureMessageMaterial = z.infer<typeof captureMessageMaterial>
export type OriginalMaterialMessage = Pick<
  MaterialMessageOrigin,
  'kind' | 'parentId' | 'messageId' | 'digest'
> & {
  body: string
  createdAt: string
}
