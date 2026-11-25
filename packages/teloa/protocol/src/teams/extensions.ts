import { z } from 'zod'
import { extensionPackageName, resourceRef, type ResourceRef } from './definitions.ts'

export const extensionArtifactMaxBytes = 20 * 1024 * 1024

/** The supervisor assigns one isolated installation to an exact team resource and environment. */
export const extensionHostSelection = z.strictObject({
  teamId: z.uuid(),
  environmentId: z.uuid(),
  resourceId: z.uuid(),
  name: extensionPackageName,
  version: resourceRef.shape.version,
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export type ExtensionHostSelection = z.infer<typeof extensionHostSelection>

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
  runtime: 'unverified'
}

export interface TeamExtensionDetail extends TeamExtension {
  versionId: string
  file: { state: 'required' | 'verified' | 'damaged'; bytes: number | null }
  description: string
  preparedFrom: { origin: 'file' | 'official'; source: string; key: string; version: string }
  usedBy: { id: string; title: string; required: boolean; resource: ResourceRef }[]
}
