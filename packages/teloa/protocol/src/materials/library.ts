import { z } from 'zod'
import type { MaterialDocument } from './index.ts'

export const libraryView = z.enum(['recent', 'star', 'mine', 'local', 'space'])
export type LibraryView = z.infer<typeof libraryView>
const id = z.uuid()
const name = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((s) => !s.includes('\0'))
export const libraryChange = z.strictObject({
  requestId: id,
  expectedRevision: z.int().nonnegative(),
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('createFolder'), parent: id.nullable(), name }),
    z.strictObject({ kind: z.literal('renameFolder'), folder: id, name }),
    z.strictObject({ kind: z.literal('moveFolder'), folder: id, parent: id.nullable() }),
    z.strictObject({ kind: z.literal('place'), document: id, folder: id.nullable() }),
    z.strictObject({ kind: z.literal('favorite'), document: id, favorite: z.boolean() }),
  ]),
})
export const libraryVisit = z.strictObject({ requestId: id, version: z.int().positive() })
export type LibraryChange = z.infer<typeof libraryChange>
export interface LibraryFolder {
  id: string
  parent: string | null
  name: string
  documents: number
}
export interface LibraryDirectory {
  revision: number
  rootDocuments: number
  folders: LibraryFolder[]
}
export interface LibraryItem extends MaterialDocument {
  folder: string | null
  location: string
  favorite: boolean
  visitedAt: string | null
}
/** Direct uses of the original editions, visible to the signed-in library owner. */
export type MaterialUsage = {
  id: string
  targetId: string
  title: string
  version: number
} & (
  | { kind: 'conversation'; messageId: string; sourceId: string }
  | { kind: 'project'; shareId: string }
  | { kind: 'group'; messageId: string; count: number }
  | { kind: 'task' | 'employee'; teamId: string }
)
