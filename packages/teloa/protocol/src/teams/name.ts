import { z } from 'zod'

export const renameTeam = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  name: z.string().trim().min(1).max(240),
})
export type RenameTeam = z.infer<typeof renameTeam>
export interface TeamName {
  name: string
  revision: number
}
export interface TeamNameReview {
  teamId: string
  current: TeamName
  requestId: string | null
  receipt: TeamName | null
}
