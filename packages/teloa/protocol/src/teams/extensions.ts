import { z } from 'zod'
import { resourceRef, type ResourceRef } from './definitions.ts'
import { packageName } from './package-identity.ts'
import type { EnvironmentProgramPermission } from './environment-program-permission.ts'
export {
  environmentProgramPermissionRequest as extensionPermissionRequest,
  type EnvironmentProgramPermission as ExtensionPermission,
  type EnvironmentProgramPermissionRequest as ExtensionPermissionRequest,
} from './environment-program-permission.ts'

export const extensionArtifactMaxBytes = 20 * 1024 * 1024

/** The supervisor assigns one isolated installation to an exact team resource and environment. */
export const extensionHostSelection = z.strictObject({
  teamId: z.uuid(),
  environmentId: z.uuid(),
  resourceId: z.uuid(),
  name: packageName,
  version: resourceRef.shape.version,
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export type ExtensionHostSelection = z.infer<typeof extensionHostSelection>

const count = z.number().int().nonnegative().max(65535)
export const extensionHostStatus = z
  .strictObject({
    installed: z.boolean(),
    selected: z.boolean(),
    rows: count,
    active: count,
    restartRequired: z.literal(true).optional(),
    runtime: z.enum([
      'absent',
      'unverified',
      'failed',
      'transitioning',
      'running',
      'partial',
      'stopped',
    ]),
  })
  .refine((status) => {
    const { installed, selected, active, rows, runtime } = status
    if (active > rows) return false
    if (
      status.restartRequired &&
      !(
        installed &&
        (selected
          ? runtime === 'stopped' || runtime === 'partial'
          : active > 0 && (runtime === 'running' || runtime === 'partial'))
      )
    )
      return false
    if (!installed)
      return !selected && rows === 0 && (runtime === 'absent' || runtime === 'unverified')
    // A saved choice can differ from the running entries until the host restarts.
    switch (runtime) {
      case 'absent':
        return false
      case 'stopped':
        return active === 0
      case 'partial':
        return active > 0 && active < rows
      case 'running':
        return active > 0 && active === rows
      default:
        return true
    }
  })
export type ExtensionHostStatus = z.infer<typeof extensionHostStatus>

/** Read-only access to one supervised installation. Only its controller holds the command handle. */
export interface ExtensionHostObservation {
  readonly selection: Readonly<ExtensionHostSelection>
  readonly closed: AbortSignal
  readStatus(): Promise<ExtensionHostStatus>
  onChange(listener: () => void, until: AbortSignal): void
}

const teamExtension = z.object({
  id: z.uuid(),
  team: z.object({ id: z.uuid(), name: z.string() }),
  version: resourceRef.extend({
    kind: z.literal('extension'),
    title: z.string(),
    digest: extensionHostSelection.shape.digest,
  }),
  artifact: z.object({
    name: z.string(),
    version: z.string(),
    digest: extensionHostSelection.shape.digest,
  }),
  environment: z.object({
    id: z.uuid().nullable(),
    nodeId: z.uuid().nullable(),
    status: z.enum(['unpaired', 'online', 'offline']),
  }),
  runtime: extensionHostStatus.shape.runtime,
})
export type TeamExtension = z.infer<typeof teamExtension>

export const teamExtensionPage = z
  .object({
    teamId: z.uuid().nullable(),
    after: z.uuid().nullable(),
    items: z.array(teamExtension).max(50),
    next: z.uuid().nullable(),
  })
  .refine(
    (page) =>
      page.items.every((item) => page.teamId === null || item.team.id === page.teamId) &&
      (page.next === null || page.next === page.items.at(-1)?.id),
  )
export type TeamExtensionPage = z.infer<typeof teamExtensionPage>

export interface TeamExtensionDetail extends TeamExtension {
  versionId: string
  entry: { permissionId: string; versionId: string } | null
  control: { permissionId: string; revision: string } | null
  enablement: { selected: boolean; restartRequired: boolean } | null
  permission: EnvironmentProgramPermission | null
  file: { state: 'required' | 'verified' | 'damaged'; bytes: number | null }
  description: string
  preparedFrom: { origin: 'file' | 'official'; source: string; key: string; version: string }
  usedBy: { id: string; title: string; required: boolean; resource: ResourceRef }[]
}
