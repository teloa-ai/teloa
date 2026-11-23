import { z } from 'zod'

const folderName = z
  .string()
  .max(160)
  .transform((s) => s.trim().replace(/\s+/gu, ' ').normalize('NFC'))
  .refine(
    (s) =>
      s.length > 0 &&
      Array.from(s).length <= 40 &&
      Array.from(s).every((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127),
  )
export const folderEntry = z.strictObject({ kind: z.enum(['conversation', 'group']), id: z.uuid() })
export const dialogueFolderChange = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('create'), name: folderName }),
    z.strictObject({ kind: z.literal('rename'), folderId: z.uuid(), name: folderName }),
    z.strictObject({ kind: z.literal('collapse'), folderId: z.uuid(), collapsed: z.boolean() }),
    z.strictObject({ kind: z.literal('remove'), folderId: z.uuid() }),
    z.strictObject({
      kind: z.literal('move'),
      entry: folderEntry,
      folderId: z.uuid().nullable(),
      fromFolderId: z.uuid().nullable().optional(),
      expandDestination: z.boolean().optional(),
    }),
  ]),
})
export type FolderEntry = z.infer<typeof folderEntry>
export type DialogueFolderChange = z.infer<typeof dialogueFolderChange>
export interface DialogueFolder {
  id: string
  name: string
  collapsed: boolean
  assistant: number
  employee: number
  group: number
}
export interface DialogueFolders {
  revision: number
  folders: DialogueFolder[]
}
