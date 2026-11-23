import { z } from 'zod'
import { environmentPath } from './environments.ts'

export const workingFilePartBytes = 128 * 1024
export const revisionDigest = z.string().regex(/^[a-f0-9]{64}$/)
export const workingFileQuery = z.strictObject({
  path: environmentPath,
  offset: z.int().nonnegative(),
  limit: z.int().min(1).max(workingFilePartBytes),
  version: revisionDigest.nullable(),
  exactPath: z.literal(true).optional(),
})
export const workingFileInfo = z.strictObject({
  path: environmentPath,
  version: revisionDigest,
  bytes: z.int().nonnegative(),
  offset: z.int().nonnegative(),
  length: z.int().nonnegative().max(workingFilePartBytes),
  digest: revisionDigest,
})
export type WorkingFileQuery = z.infer<typeof workingFileQuery>
export type WorkingFileInfo = z.infer<typeof workingFileInfo>
