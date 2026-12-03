import { z } from 'zod'
import { assistantModeState } from './conversation-directory.ts'
import { dialogueEmployee } from './employee-dialogues.ts'
import { environmentPath, environmentProfile } from './environments.ts'

const environmentChoice = z.object({
  id: z.uuid(),
  nodeId: z.uuid(),
  online: z.boolean(),
  composerCommands: z.literal(true).optional(),
  supportsCreator: z.literal(true).optional(),
  available: z.boolean(),
  profile: environmentProfile.nullable(),
})
export type EnvironmentChoice = z.infer<typeof environmentChoice>

export const conversationPlace = z.object({
  assistantMode: assistantModeState.optional(),
  canAssignFromMessage: z.boolean().optional(),
  employee: dialogueEmployee.optional(),
  revision: z.int().nonnegative(),
  fixed: z.boolean(),
  activity: z.string().optional(),
  teamId: z.uuid().nullable(),
  environmentId: z.uuid().nullable(),
  directory: environmentPath.nullable(),
  environments: z.array(environmentChoice),
  teams: z.array(z.object({ id: z.uuid(), name: z.string(), isGeneral: z.boolean() })),
})
export type ConversationPlace = z.infer<typeof conversationPlace>
