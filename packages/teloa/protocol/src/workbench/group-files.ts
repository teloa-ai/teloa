import { z } from 'zod'
import { conversationFileUpload } from './message-files.ts'

const extensions = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
  'application/pdf': ['.pdf'],
  'text/plain': ['.txt', '.log'],
  'text/markdown': ['.md'],
  'text/csv': ['.csv'],
  'application/json': ['.json'],
} satisfies Record<string, string[]>

export const groupFileAccept = Object.values(extensions).flat().join(',')
export const groupFileLimit = 8
export function groupFileIsImage(type: string) {
  return type === 'image/png' || type === 'image/jpeg' || type === 'image/webp'
}
export function groupFileIssue(name: string, type: string, bytes: number) {
  if (!Object.hasOwn(extensions, type)) return 'unsupported'
  if (!extensions[type as keyof typeof extensions].some((ext) => name.toLowerCase().endsWith(ext)))
    return 'nameMismatch'
  const image = groupFileIsImage(type)
  if (bytes < 1 || bytes > (image ? 8 : 16) * 1024 * 1024)
    return image ? 'imageTooLarge' : 'fileTooLarge'
}
export const newGroupFile = conversationFileUpload
  .extend({ expectedRevision: z.int().nonnegative() })
  .refine((file) => !groupFileIssue(file.name, file.mediaType, file.bytes))
export type NewGroupFile = z.infer<typeof newGroupFile>
export const groupFileGrant = z.strictObject({
  active: z.boolean(),
  expectedRevision: z.int().nonnegative(),
})
const fileGrantChange = groupFileGrant.extend({ fileId: z.uuid() })
export const groupMemberGrantChanges = z.strictObject({
  changes: z
    .array(fileGrantChange)
    .min(1)
    .max(200)
    .refine((rows) => new Set(rows.map((row) => row.fileId)).size === rows.length),
})
export type GroupFileGrantChange = z.infer<typeof fileGrantChange>
export interface MemberGroupFile extends SharedGroupFile {
  revision: number
  active: boolean
}
export interface SharedGroupFile {
  id: string
  name: string
  mediaType: string
  bytes: number
  digest: string
}
export interface GroupFileReceipt {
  id: string
  complete: boolean
}
