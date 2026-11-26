import { z } from 'zod'
import { localClockTime, timeZoneName } from '../local-time.ts'

const conversation = z.strictObject({
  id: z.uuid(),
  title: z.string().nullable(),
  primary: z.boolean(),
  archived: z.boolean(),
})
const clock = { enabled: z.boolean(), localTime: localClockTime, timezone: timeZoneName }
export const dailyMemorySettings = z.strictObject({
  revision: z.int().nonnegative(),
  ...clock,
  conversations: z.array(conversation),
})
export const editDailyMemory = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  ...clock,
  conversationIds: z
    .array(z.uuid())
    .refine((ids) => new Set(ids).size === ids.length)
    .transform((ids) => ids.sort()),
})
export const dailyMemoryChoices = z.strictObject({
  items: z.array(conversation),
  next: z.uuid().nullable(),
})
export type DailyMemorySettings = z.infer<typeof dailyMemorySettings>
export type DailyMemoryConversation = z.infer<typeof conversation>
