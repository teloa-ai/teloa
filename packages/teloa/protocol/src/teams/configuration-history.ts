import type { PresentationSettings, ResourceRef, TeamResource } from './definitions.ts'
import type { WorkDirectoryPage } from '../records/directory.ts'

/** Entry identifiers belong to one team. Display revisions are local to the named resource. */
export interface TeamConfigurationEntry {
  id: string
  kind: 'adoption' | 'presentation'
  title: string
  version: string
  revision: number | null
  createdAt: string
}

export type TeamConfigurationPage = WorkDirectoryPage<TeamConfigurationEntry>

export type TeamConfigurationRecord =
  | {
      kind: 'adoption'
      source: string
      key: string
      version: string
      digest: string
      complete: boolean
      resources: (ResourceRef & {
        title: string
        digest: string
        added: boolean
        dependencies: TeamResource['dependencies']
      })[]
    }
  | {
      kind: 'presentation'
      title: string
      source: string
      key: string
      version: string
      digest: string
      selected: { revision: number; settings: PresentationSettings }
      current: { revision: number; settings: PresentationSettings }
      matches: boolean
    }
