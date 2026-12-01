import { z } from 'zod'
import {
  fixedMaterialRef,
  type FixedMaterialRef,
  type MaterialVersion,
} from '../materials/index.ts'

export const projectMaterialChange = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  change: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('add'),
      editions: z
        .array(fixedMaterialRef)
        .min(1)
        .max(100)
        .refine(
          (items) =>
            new Set(items.map((i) => i.documentId + ':' + i.version)).size === items.length,
        ),
    }),
    z.strictObject({ kind: z.literal('remove'), shareId: z.uuid() }),
    z.strictObject({ kind: z.literal('search'), shareId: z.uuid(), enabled: z.boolean() }),
  ]),
})
export type ProjectMaterialChange = z.infer<typeof projectMaterialChange>
export type ProjectMaterialItem = FixedMaterialRef & {
  id: string
  title: string
  searchable: boolean
}
export type ProjectMaterialContent = MaterialVersion & {
  projectId: string
  shareId: string
  body: string
}
