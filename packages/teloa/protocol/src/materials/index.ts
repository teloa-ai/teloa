import { z } from 'zod'
import type { MaterialMessageOrigin } from './message.ts'
import type { RetrospectiveSection } from '../projects/retrospectives.ts'

export const materialId = z.uuid()
export const materialFormat = z.enum(['markdown', 'text'])
export const materialContent = z
  .string()
  .min(1)
  .max(512000)
  .refine(
    (v) =>
      v.trim().length > 0 &&
      !v.includes('\0') &&
      v === new TextDecoder('utf-8', { ignoreBOM: true }).decode(new TextEncoder().encode(v)),
  )
const content = {
  title: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .refine((v) => !v.includes('\0')),
  format: materialFormat,
  body: materialContent,
}
const sha256Digest = z.string().regex(/^[0-9a-f]{64}$/)
export const materialCopyOrigin = z.strictObject({
  kind: z.literal('edition-copy'),
  documentId: materialId,
  version: z.int().positive(),
  digest: sha256Digest,
})
export const createMaterial = z.strictObject({
  requestId: z.uuid(),
  ...content,
  source: z.discriminatedUnion('kind', [
    materialCopyOrigin,
    z.strictObject({ kind: z.literal('authored') }),
    z.strictObject({
      kind: z.literal('file-import'),
      name: z
        .string()
        .min(1)
        .max(240)
        .regex(/^[^/\\]+\.(?:md|txt)$/i)
        .refine((v) => Array.from(v).every((c) => c.charCodeAt(0) >= 32)),
    }),
  ]),
})
export const copyMaterial = createMaterial.extend({ source: materialCopyOrigin })
export const materialCreationLookup = z.strictObject({ requestId: materialId, proof: sha256Digest })
export const materialCopyLookup = materialCreationLookup
export const materialCopyReceipt = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('missing') }),
  z.strictObject({
    state: z.literal('received'),
    documentId: materialId,
    version: z.literal(1),
    digest: sha256Digest,
  }),
])
export const reviseMaterial = z.strictObject({
  requestId: z.uuid(),
  expectedVersion: z.int().positive(),
  ...content,
})
export const materialDistribution = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  allowed: z.boolean(),
})
export const materialTeamUse = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  use: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('follow'), searchable: z.boolean() }),
    z.strictObject({
      mode: z.literal('fixed'),
      version: z.int().positive(),
      searchable: z.boolean(),
    }),
    z.strictObject({ mode: z.literal('remove') }),
  ]),
})
export type CreateMaterial = z.infer<typeof createMaterial>
export type ReviseMaterial = z.infer<typeof reviseMaterial>
export type MaterialDistribution = z.infer<typeof materialDistribution>
export type MaterialTeamUse = z.infer<typeof materialTeamUse>
export const materialSearchEnrollment = z.strictObject({
  employeeId: z.uuid(),
  expectedVersion: z.int().positive(),
  expectedRevision: z.int().nonnegative(),
})
export type MaterialSearchEnrollment = z.infer<typeof materialSearchEnrollment>
export const changeMaterialSearch = materialSearchEnrollment
  .omit({ employeeId: true })
  .extend({ searchable: z.boolean() })
export type ChangeMaterialSearch = z.infer<typeof changeMaterialSearch>
export interface MaterialSearchReceipt {
  documentId: string
  version: number
  revision: number
  searchable: boolean
  changed: boolean
}
export const materialIndexRebuild = z.strictObject({ digest: z.string().regex(/^[a-f0-9]{64}$/) })
/** Only the effective edition in this team and, if supplied, the selected employee's current grant. */
export type MaterialIndexEntry = Pick<
  MaterialVersion,
  'documentId' | 'version' | 'title' | 'digest'
> & {
  useRevision: number
  /** Null means excluded from this team's search. Zero means enrolled with no stored passages. */
  passages: number | null
}
export interface MaterialRetrievalGroup {
  id: string
  name: string
  teamId: string
  teamName: string
  documents: number
}
export interface MaterialEnrollmentReceipt {
  documentId: string
  version: number
  revision: number
  outcome: 'added' | 'present'
}
export interface TeamLibraryMaterial extends MaterialVersion {
  following: boolean
  searchable: boolean
  useRevision: number
}

export interface MaterialVersion {
  teamId?: string | null
  author?: { kind: 'employee' | 'owner' | 'source'; id: string; turnId?: string } | null
  documentId: string
  version: number
  title: string
  format: z.infer<typeof materialFormat>
  digest: string
  bytes: number
  createdAt: string
  distributable: boolean
  distributionRevision: number
}
export interface MaterialDocument {
  id: string
  source: MaterialSource
  latest: MaterialVersion
}
export interface MaterialHistoryPage {
  documentId: string
  source: MaterialSource
  head: number
  versions: MaterialVersion[]
  next: number | null
}
export interface MaterialUse {
  teamId: string
  localVersion: number | null
  baseVersion: number | null
  version: number | null
  active: boolean
  searchable: boolean
  revision: number
}

export type MaterialSource =
  | Exclude<CreateMaterial['source'], { kind: 'edition-copy' }>
  | (z.infer<typeof materialCopyOrigin> & { title: string; bytes: number; location?: string })
  | { kind: 'authored'; message: MaterialMessageOrigin }
  | { kind: 'package'; source: string; key: string }
  | { kind: 'tracked-markdown' }
  | {
      kind: 'project-retrospective'
      projectId: string
      retrospectiveId: string
      section: RetrospectiveSection
    }
const localPath = z
  .string()
  .min(1)
  .max(4096)
  .regex(/\.(?:md|markdown)$/iu)
  .refine((v) => Array.from(v).every((c) => c.charCodeAt(0) >= 32))
export const previewTrackedMaterial = z.strictObject({ environmentId: materialId, path: localPath })
export const confirmTrackedMaterial = previewTrackedMaterial.extend({
  requestId: z.uuid(),
  version: z.string().regex(/^[a-f0-9]{64}$/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export type TrackedMaterialInput = z.infer<typeof confirmTrackedMaterial>
export interface TrackedMaterialPreview {
  environmentId: string
  path: string
  version: string
  digest: string
  bytes: number
  body: string
  title: string
}
export interface TrackedMaterialState {
  environmentId: string
  environmentName: string
  path: string
  active: boolean
  checkedAt: string
  status: 'current' | 'offline' | 'unavailable' | 'changed' | 'stopped'
  head: number
}
export const employeeMaterialGrant = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  access: z.enum(['none', 'read', 'edit']),
})
export type EmployeeMaterialGrant = z.infer<typeof employeeMaterialGrant>
export type MaterialGrantView = {
  id: string
  name: string
  status: string
  access: EmployeeMaterialGrant['access']
  revision: number
}
export const fixedMaterialRef = z.strictObject({
  documentId: materialId,
  version: z.int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export type FixedMaterialRef = z.infer<typeof fixedMaterialRef>

export const dialogueMaterialEditCard = fixedMaterialRef.extend({
  toolPosition: z.int().positive().nullable().optional(),
  conversationId: z.uuid(),
  messageId: z.uuid(),
  executionId: z.uuid(),
  teamId: z.uuid(),
  employeeId: z.uuid(),
  title: content.title,
})
export type DialogueMaterialEditCard = z.infer<typeof dialogueMaterialEditCard>
export interface DialogueMaterialEditPage {
  conversationId: string
  items: DialogueMaterialEditCard[]
  next: string | null
}
export const dialogueMaterialEditContent = z.strictObject({
  card: dialogueMaterialEditCard,
  body: materialContent,
  bytes: z.int().positive(),
})

export type MaterialTaskReference = FixedMaterialRef & { title: string; revision: number }
export const changeTaskMaterial = fixedMaterialRef.extend({
  active: z.boolean(),
  expectedRevision: z.int().nonnegative(),
})

export const resolveMaterialEdit = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  original: z.int().positive(),
  local: z.int().positive(),
  keep: z.enum(['team', 'original']),
})
export type TeamEditionState = {
  teamId: string
  documentId: string
  current: number
  original: number
  base: number | null
  local: number | null
  revision: number
}
export const adoptPackageMaterial = z.strictObject({
  expectedHead: z.int().positive(),
  version: z.int().positive(),
})
