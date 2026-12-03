import { z } from 'zod'
import {
  environmentDirectory,
  environmentPath,
  environmentProfile,
} from '../workbench/environments.ts'

export const workspaceCapability = 'environment-directory-v1'
export const workspaceOnline = z.strictObject({
  type: z.literal('workspaceOnline'),
  profile: environmentProfile,
})
export const directoryRequest = z.strictObject({
  type: z.literal('directoryRequest'),
  id: z.uuid(),
  path: environmentPath.nullable(),
  after: z.string().max(1024).nullable(),
  entries: z.boolean(),
  referenceQuery: z.string().max(1024).optional(),
})
export const directoryResult = z.strictObject({
  type: z.literal('directoryResult'),
  id: z.uuid(),
  result: z.union([
    environmentDirectory,
    z.strictObject({ error: z.enum(['directory_unavailable', 'directory_busy']) }),
  ]),
})
export const executionPlace = z.strictObject({
  directory: environmentPath,
  team: z.strictObject({ id: z.uuid(), name: z.string().min(1).max(256) }).nullable(),
})
export type DirectoryRequest = z.infer<typeof directoryRequest>
export type DirectoryResult = z.infer<typeof directoryResult>
export type ExecutionPlace = z.infer<typeof executionPlace>
