import { z } from 'zod'
import { readAssistantProposal } from '../assistant-proposals.ts'

const name = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine((value) => !value.includes('\0'))
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const action = z.enum(['grant', 'revoke'])
export const employeeGrantProposal = z.strictObject({
  team: name,
  employee: name,
  changes: z
    .array(z.strictObject({ action, application: name, account: name, tool: name }))
    .min(1)
    .max(20),
})

export function readEmployeeGrantProposal(body: string) {
  return employeeGrantProposal.safeParse(readAssistantProposal(body, 'permissions')).data
}

export const employeeGrantProposalInput = z.strictObject({ requestId: z.uuid(), proof: digest })
export const employeeGrantProposalReview = z.strictObject({
  conversationId: z.uuid(),
  messageId: z.uuid(),
  proof: digest,
  teamId: z.uuid(),
  employeeId: z.uuid(),
  team: name,
  employee: name,
  changes: z
    .array(z.strictObject({ action, application: name, account: name, tool: name }))
    .min(1)
    .max(20),
})
export const employeeGrantProposalReceipt = employeeGrantProposalReview.extend({
  requestId: z.uuid(),
})
export const employeeGrantProposalStatus = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('review'), review: employeeGrantProposalReview }),
  z.strictObject({ state: z.literal('confirmed'), receipt: employeeGrantProposalReceipt }),
])
export type EmployeeGrantProposalReview = z.infer<typeof employeeGrantProposalReview>
export type EmployeeGrantProposalReceipt = z.infer<typeof employeeGrantProposalReceipt>
