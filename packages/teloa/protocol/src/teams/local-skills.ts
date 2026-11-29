import { z } from 'zod'
import type { ResourceRef } from './definitions.ts'
import type { ProgramExecutionHost } from './environment-program-permission.ts'

export const skillDirectoryLimits = {
  files: 500,
  fileBytes: 2 * 1024 * 1024,
  totalBytes: 20 * 1024 * 1024,
} as const
const digest = z.string().regex(/^[a-f0-9]{64}$/u)

export const localSkillMetadata = z.strictObject({
  id: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]*$/u),
  title: z.string().trim().min(1).max(120),
  version: z
    .string()
    .trim()
    .max(80)
    .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u),
  categories: z
    .array(z.string().trim().min(1).max(80))
    .max(20)
    .refine((values) => new Set(values).size === values.length),
})
export type LocalSkillMetadata = z.infer<typeof localSkillMetadata>
export const fixedSkillDirectory = z.strictObject({
  metadata: localSkillMetadata,
  digest,
  fileCount: z.int().min(1).max(skillDirectoryLimits.files),
  bytes: z.int().min(1).max(skillDirectoryLimits.totalBytes),
})

/** File names identify bytes in this edition. They are never host paths. */
export function validSkillPath(path: string) {
  return (
    path.length > 0 &&
    path.length <= 500 &&
    !/[\\:?%#]/u.test(path) &&
    !Array.from(path).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  )
}
export const localSkillFile = z.strictObject({
  path: z.string().refine(validSkillPath),
  bytes: z.int().min(0).max(skillDirectoryLimits.fileBytes),
  digest,
})
export type LocalSkillFile = z.infer<typeof localSkillFile>
export const skillImportRequest = z.strictObject({
  requestId: z.uuid(),
  metadata: localSkillMetadata,
  files: z
    .array(localSkillFile)
    .min(1)
    .max(skillDirectoryLimits.files)
    .refine(
      (files) =>
        files.every((f, i) => i === 0 || f.path > files[i - 1]!.path) &&
        files.filter((f) => f.path.split('/').at(-1) === 'SKILL.md').length === 1 &&
        files.some((f) => f.path === 'SKILL.md' && f.bytes > 0) &&
        files.reduce((sum, f) => sum + f.bytes, 0) <= skillDirectoryLimits.totalBytes,
    ),
})
export type SkillImportRequest = z.infer<typeof skillImportRequest>
export const skillEditionUsagePage = z.object({
  edition: z.uuid(),
  after: z.uuid().nullable(),
  next: z.uuid().nullable(),
  total: z.int().nonnegative(),
  items: z.array(z.object({ id: z.uuid(), teamId: z.uuid(), teamName: z.string() })).max(50),
})
export type SkillEditionUsagePage = z.infer<typeof skillEditionUsagePage>
export interface LocalSkillSummary {
  id: string
  metadata: LocalSkillMetadata
  digest: string
  bytes: number
  fileCount: number
}
export interface TeamSkillInstallation {
  id: string
  teamId: string
  teamName: string
  key: string
  title: string
  version: string
  editionId: string | null
  state: 'ready' | 'directory-required' | 'program-required' | 'program-staged'
}
export const skillProgramPermissionRequest = z.strictObject({
  requestId: z.uuid(),
  versionId: z.uuid(),
  digest,
  previousRevision: z.int().nonnegative(),
  granted: z.boolean(),
})
export type SkillProgramPermissionRequest = z.infer<typeof skillProgramPermissionRequest>
export interface SkillProgramDecision {
  requestId: string
  revision: number
  granted: boolean
}
export const teamSkillHostObservation = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('scripts'), isolationCheckedAt: z.iso.datetime() }),
  z.strictObject({ mode: z.literal('receipts-only') }),
  z.strictObject({ mode: z.literal('isolation-unavailable') }),
])
export const teamSkillHostStatus = z.strictObject({
  observedAt: z.iso.datetime(),
  observation: teamSkillHostObservation,
})
export type TeamSkillHostStatus = z.infer<typeof teamSkillHostStatus>
export interface TeamSkillProgram {
  teamId: string
  teamName: string
  resourceId: string
  title: string
  source: string
  key: string
  version: string
  versionId: string
  artifact: string
  digest: string
  file: { state: 'required' | 'verified' | 'damaged'; bytes: number | null }
  permission: SkillProgramDecision | null
  isolation: 'unverified'
  executionHost: ProgramExecutionHost
}
export interface LocalSkillDetail extends LocalSkillSummary {
  files: LocalSkillFile[]
  text: string
  resource: ResourceRef
}
export interface SkillImportReceipt {
  id: string
  digest: string
  ready: boolean
}
