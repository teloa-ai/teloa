import { z } from 'zod'
import { resourceRef } from './definitions.ts'
import { packageName } from './package-identity.ts'
import { programPermissionReply } from './environment-program-permission.ts'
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

export const teamExtensionDetail = teamExtension
  .extend({
    versionId: z.uuid(),
    entry: z.object({ permissionId: z.uuid(), versionId: z.uuid() }).nullable(),
    control: z.object({ permissionId: z.uuid(), revision: z.uuid() }).nullable(),
    enablement: z.object({ selected: z.boolean(), restartRequired: z.boolean() }).nullable(),
    permission: programPermissionReply.shape.current,
    file: z.object({
      state: z.enum(['required', 'verified', 'damaged']),
      bytes: z.int().nonnegative().nullable(),
    }),
    description: z.string(),
    preparedFrom: z.object({
      origin: z.enum(['file', 'official']),
      source: z.string(),
      key: z.string(),
      version: z.string(),
    }),
    usedBy: z.array(
      z.object({ id: z.uuid(), title: z.string(), required: z.boolean(), resource: resourceRef }),
    ),
  })
  .refine(
    ({ versionId, environment, artifact, permission, control, entry, enablement, runtime }) => {
      if (
        permission &&
        (permission.versionId !== versionId ||
          permission.digest !== artifact.digest ||
          permission.environmentId !== environment.id ||
          permission.nodeId !== environment.nodeId)
      )
        return false
      if (
        control &&
        (!enablement ||
          permission?.level !== 'run' ||
          control.permissionId !== permission.requestId)
      )
        return false
      return (
        !entry ||
        (permission?.level === 'run' &&
          entry.permissionId === permission.requestId &&
          entry.versionId === versionId &&
          enablement?.selected === true &&
          runtime === 'running')
      )
    },
  )
export type TeamExtensionDetail = z.infer<typeof teamExtensionDetail>
