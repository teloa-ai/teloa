import { z } from 'zod'
import { resourceRef, type ResourceRef } from './definitions.ts'
import { packageName } from './package-identity.ts'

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
  .refine(
    (s) =>
      s.active <= s.rows &&
      (s.runtime !== 'running' || (s.installed && s.active > 0 && s.active === s.rows)),
  )
export type ExtensionHostStatus = z.infer<typeof extensionHostStatus>

/** Read-only access to one supervised installation. Only its controller holds the command handle. */
export interface ExtensionHostObservation {
  readonly selection: Readonly<ExtensionHostSelection>
  readonly closed: AbortSignal
  readStatus(): Promise<ExtensionHostStatus>
  onChange(listener: () => void, until: AbortSignal): void
}

const extensionPermissionLevel = z.enum(['none', 'prepare', 'run'])
export const extensionPermissionRequest = z.strictObject({
  requestId: z.uuid(),
  versionId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  environmentId: z.uuid(),
  nodeId: z.uuid(),
  previousRevision: z.number().int().nonnegative().max(2147483646),
  level: extensionPermissionLevel,
})
export type ExtensionPermissionRequest = z.infer<typeof extensionPermissionRequest>
export type ExtensionPermission = Omit<ExtensionPermissionRequest, 'previousRevision'> & {
  revision: number
}
export interface TeamExtension {
  id: string
  team: { id: string; name: string }
  version: ResourceRef & { kind: 'extension'; title: string; digest: string }
  artifact: { name: string; version: string; digest: string }
  environment: {
    id: string | null
    nodeId: string | null
    status: 'unpaired' | 'online' | 'offline'
  }
  runtime: ExtensionHostStatus['runtime']
}

export interface TeamExtensionDetail extends TeamExtension {
  versionId: string
  permission: ExtensionPermission | null
  file: { state: 'required' | 'verified' | 'damaged'; bytes: number | null }
  description: string
  preparedFrom: { origin: 'file' | 'official'; source: string; key: string; version: string }
  usedBy: { id: string; title: string; required: boolean; resource: ResourceRef }[]
}
