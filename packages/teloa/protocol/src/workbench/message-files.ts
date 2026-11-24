import { z } from 'zod'
import { fileSizeLimit } from '../file-limits.ts'

export const maxMessageFiles = 32
export const conversationFileMetadata = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(200)
    .refine(
      (name) =>
        name !== '.' &&
        name !== '..' &&
        !name.includes('/') &&
        !name.includes('\\') &&
        Array.from(name).every((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127),
    ),
  mediaType: z
    .string()
    .max(200)
    .regex(/^(?:[\w!#$&^.+-]+\/[\w!#$&^.+-]+)?$/u),
  bytes: z.int().nonnegative().max(fileSizeLimit),
})
export const conversationFileUpload = conversationFileMetadata.extend({
  requestId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
})
export type ConversationFileUpload = z.infer<typeof conversationFileUpload>
export interface ConversationUploadReceipt {
  id: string
  partBytes: number
  received: number[]
  complete: boolean
}
