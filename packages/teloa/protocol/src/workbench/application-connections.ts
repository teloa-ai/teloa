import { z } from 'zod'

export const applicationConnectionChoice = z.strictObject({
  applicationId: z.uuid(),
  connectionId: z.uuid(),
})
export const applicationConnectionChoices = z
  .array(applicationConnectionChoice)
  .min(1)
  .max(16)
  .refine((rows) => new Set(rows.map((row) => row.applicationId)).size === rows.length)
export type ApplicationConnectionChoice = z.infer<typeof applicationConnectionChoice>
export const applicationConnectionOption = applicationConnectionChoice.extend({
  title: z.string(),
  name: z.string(),
  isTeamDefault: z.boolean(),
})
export type ApplicationConnectionOption = z.infer<typeof applicationConnectionOption>

export const projectApplicationConnection = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  teamId: z.uuid(),
  applicationId: z.uuid(),
  connectionId: z.uuid().nullable(),
})

export interface ProjectApplicationConnections {
  projectId: string
  revision: number
  teams: {
    team: { id: string; name: string }
    options: ApplicationConnectionOption[]
    configured: (ApplicationConnectionChoice & { teamId: string; title: string; name: string })[]
  }[]
}
