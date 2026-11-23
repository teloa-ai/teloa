import { z } from 'zod'
import type { TeamResource } from '../teams/definitions.ts'
export const proposedAction = z.strictObject({
  actionId: z.uuid(),
  parameters: z.record(z.string().min(1).max(120), z.json()),
})
export const requestWorkAction = proposedAction.extend({ requestId: z.uuid() })
export type ProposedAction = z.infer<typeof proposedAction>
export type RequestWorkAction = z.infer<typeof requestWorkAction>
export interface WorkActionChoice {
  id: string
  title: string
  application: string
  tool: string
  lookup: string
  available: boolean
  reason: string | null
  parameters?: Extract<TeamResource, { kind: 'business-action' }>['definition']['parameters']
}
