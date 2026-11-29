import type {
  ResourceRef,
  TeamResource,
  TeamHandoffRule,
  PortablePresentation,
  PresentationSettings,
} from './definitions.ts'
import type { TeamLifecycle } from './lifecycle.ts'
import type { ManagedApplicationProgram } from './application-program.ts'
export interface TeamApplicationEntry {
  id: string
  teamId: string
  teamName: string
  title: string
  version: string
  transport: 'http' | 'cli' | 'mcp'
  mcpTransport: 'streamable-http' | 'stdio' | null
}
export type TeamPreviewResource = ResourceRef & {
  digest: string
  title: string
  description: string
  dependencies: TeamResource['dependencies']
  program?: ManagedApplicationProgram
  tools?: Extract<TeamResource, { kind: 'application' }>['definition']['tools']
}
export interface TeamPreview {
  unavailablePlugins?: ResourceRef[]
  presentations?: PortablePresentation[]
  handoffs?: TeamHandoffRule[]
  source: string
  key: string
  version: string
  title: string
  digest: string
  review: 'bundled' | 'reviewed' | 'unreviewed'
  origin: 'official' | 'file'
  resources: TeamPreviewResource[]
  conflicts: ResourceRef[]
  reused: ResourceRef[]
  missing: { required: boolean; resource: ResourceRef; neededBy: ResourceRef }[]
  previous: { id: string; name: string; version: string; digest: string }[]
}
export interface TeamDetail extends TeamLifecycle {
  id: string
  name: string
  isGeneral: boolean
  isExample: boolean
  environmentId: string
  employees: {
    id: string
    resourceId: string
    identityId: string
    name: string
    status: string
    duties: string
    avatarKey: import('./employee-avatars.ts').RoleAvatarKey | null
  }[]
  resources: {
    id: string
    versionId: string
    digest: string
    resource: TeamResource
    settings?: PresentationSettings | null
    settingsRevision?: number
    enabled: boolean
  }[]
}
export interface TeamReadiness {
  nativeInstallation?: { directory: string; shell: 'posix' | 'powershell' }
  online: boolean
  nodeId: string | null
  environmentId: string | null
  resources: {
    id: string
    kind: TeamResource['kind']
    title: string
    enabled: boolean
    missing: string[]
    bindings: Record<string, string>
    assigneeRevision?: number
    inheritedModelId?: string
    skillEditionId?: string
  }[]
}
export function applicationReady(
  team: Pick<TeamReadiness, 'online'>,
  resource: Pick<TeamReadiness['resources'][number], 'kind' | 'missing'> | undefined,
) {
  return team.online && resource?.kind === 'application' && resource.missing.length === 0
}
export interface TeamPreparationReceipt {
  id: string
  requestId: string
  teamId: string
  digest: string
  version: string
  team: TeamDetail
}
