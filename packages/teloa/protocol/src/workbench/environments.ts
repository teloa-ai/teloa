import { z } from 'zod'

export const environmentPath = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !value.includes('\0'))
export const environmentProfile = z.strictObject({
  kind: z.enum(['computer', 'container', 'server']),
  name: z.string().min(1).max(180),
  account: z.string().min(1).max(180),
  directory: environmentPath,
  platformHost: z.boolean(),
  shells: z.array(environmentPath).max(16).optional(),
})
export const directoryEntry = z.strictObject({
  name: z.string().min(1).max(1024),
  path: environmentPath,
  kind: z.enum(['directory', 'file', 'link', 'other']),
})
export const environmentDirectory = z.strictObject({
  path: environmentPath,
  parent: environmentPath.nullable(),
  entries: z.array(directoryEntry).max(32),
  next: z.string().max(1024).nullable(),
})
export const changeConversationPlace = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('team'), teamId: z.uuid().nullable() }),
    z.strictObject({ kind: z.literal('environment'), environmentId: z.uuid() }),
    z.strictObject({
      kind: z.literal('directory'),
      environmentId: z.uuid(),
      path: environmentPath.nullable(),
    }),
  ]),
})
export type EnvironmentProfile = z.infer<typeof environmentProfile>
export type EnvironmentDirectory = z.infer<typeof environmentDirectory>
export type DirectoryEntry = z.infer<typeof directoryEntry>
export type ChangeConversationPlace = z.infer<typeof changeConversationPlace>
export interface ConversationPlaceReceipt {
  requestId: string
  revision: number
  proof: string
}
export interface EnvironmentChoice {
  id: string
  nodeId: string
  online: boolean
  supportsCreator?: true
  available: boolean
  profile: EnvironmentProfile | null
}
export interface ConversationPlace {
  assistantMode?: import('./conversation-directory.ts').AssistantModeState
  canAssignFromMessage?: boolean
  employee?: import('./employee-dialogues.ts').DialogueEmployee
  revision: number
  fixed: boolean
  teamId: string | null
  environmentId: string | null
  directory: string | null
  environments: EnvironmentChoice[]
  teams: { id: string; name: string; isGeneral: boolean }[]
}
