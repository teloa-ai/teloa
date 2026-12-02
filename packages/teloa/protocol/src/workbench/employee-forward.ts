import { z } from 'zod'
import { maxMessageFiles } from './message-files.ts'
import { submittedMessageReceipt } from './messages.ts'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const unique = (ids: string[]) => new Set(ids).size === ids.length
export const employeeForwardInput = z
  .strictObject({
    requestId: z.uuid(),
    teamId: z.uuid(),
    employeeId: z.uuid(),
    parts: z
      .array(
        z
          .strictObject({
            messageId: z.uuid(),
            digest,
            start: z.int().nonnegative(),
            end: z.int().nonnegative(),
            files: z.array(z.uuid()).max(maxMessageFiles).refine(unique),
          })
          .refine(
            (part) => part.end > part.start || (part.end === part.start && part.files.length > 0),
          ),
      )
      .min(1)
      .max(8),
  })
  .refine((input) => unique(input.parts.map((part) => part.messageId)))
  .refine(
    (input) => input.parts.reduce((total, part) => total + part.files.length, 0) <= maxMessageFiles,
  )
export type EmployeeForwardInput = z.infer<typeof employeeForwardInput>

export const employeeForwardReceipt = submittedMessageReceipt.extend({
  employeeId: z.uuid(),
  teamId: z.uuid(),
  sourceConversationId: z.uuid(),
  proof: digest,
})
export type EmployeeForwardReceipt = z.infer<typeof employeeForwardReceipt>

export const employeeForwardStatus = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('pending'), requestId: z.uuid(), proof: digest }),
  z.strictObject({ state: z.literal('accepted'), receipt: employeeForwardReceipt }),
])
