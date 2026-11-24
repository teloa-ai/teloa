import type { ResourceRef } from './definitions.ts'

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
  description: string
  preparedFrom: { origin: 'file' | 'official'; source: string; key: string; version: string }
  usedBy: { id: string; title: string; required: boolean; resource: ResourceRef }[]
}
