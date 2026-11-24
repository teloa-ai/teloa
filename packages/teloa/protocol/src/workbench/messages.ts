import { maxMessageFiles } from './message-files.ts'
import { z } from 'zod'
export const assistantMessageInput = z
  .strictObject({
    requestId: z.uuid(),
    text: z.string(),
    attachments: z
      .array(z.uuid())
      .min(1)
      .max(maxMessageFiles)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    environmentId: z.uuid().optional(),
    contextRevision: z.int().nonnegative().optional(),
  })
  .refine((input) => input.text.length > 0 || Boolean(input.attachments?.length))
