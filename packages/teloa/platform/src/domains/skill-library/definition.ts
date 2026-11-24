import type {
  LocalSkillMetadata,
  LocalSkillSummary,
  ResourceRef,
  TeamPackage,
  TeamResource,
} from '@teloa/protocol'
import { resourceRef } from '@teloa/protocol'
import { sha256 } from '@teloa/protocol/node'

export function directoryReference(metadata: LocalSkillMetadata): ResourceRef {
  // Imported skill names may contain capitals or begin with a number. A dot cannot occur in an imported name.
  const key = resourceRef.shape.key.safeParse(metadata.id).success
    ? metadata.id
    : 'skill.' + metadata.id.toLowerCase().slice(0, 45) + '.' + sha256(metadata.id).slice(0, 24)
  return { source: 'local-skill', key, kind: 'skill', version: metadata.version }
}
export function directoryPackage(row: LocalSkillSummary): TeamPackage {
  const { source, key, version } = directoryReference(row.metadata)
  const identity = {
    source,
    key,
    version,
    title: row.metadata.title,
    description: row.metadata.title,
  }
  const resource: TeamResource = {
    kind: 'skill',
    ...identity,
    dependencies: [],
    definition: {
      steps: [],
      directory: {
        metadata: row.metadata,
        digest: row.digest,
        fileCount: row.fileCount,
        bytes: row.bytes,
      },
    },
  }
  return { format: 'teloa.team/v1', ...identity, resources: [resource] }
}
