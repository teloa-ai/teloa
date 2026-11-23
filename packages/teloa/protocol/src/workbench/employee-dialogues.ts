import { z } from 'zod'

export const openEmployeeDialogue = z.strictObject({
  requestId: z.uuid(),
  projectId: z.uuid().optional(),
  mode: z.enum(['recent', 'new']).default('recent'),
})
export type OpenEmployeeDialogue = z.infer<typeof openEmployeeDialogue>
export interface DialogueEmployee {
  id: string
  name: string
  available: boolean
  teamId: string
  projectId: string | null
  projectTitle: string | null
}
