import { z } from 'zod'
import { environmentPath } from './environments.ts'

export const projectFolderChange = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('add'), path: environmentPath }),
    z.strictObject({
      kind: z.literal('rename'),
      id: z.uuid(),
      title: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .refine((value) => !value.includes('\0')),
    }),
    z.strictObject({ kind: z.literal('move'), id: z.uuid(), before: z.uuid().nullable() }),
    z.strictObject({ kind: z.literal('remove'), id: z.uuid(), confirmed: z.literal(true) }),
  ]),
})
export type ProjectFolderChange = z.infer<typeof projectFolderChange>
export interface ProjectFolder {
  id: string
  title: string
  path: string
  linkedConversations: number
}
export interface ProjectFolders {
  revision: number
  folders: ProjectFolder[]
}
export interface ProjectFolderReceipt {
  id: string
  title: string
  revision: number
}
