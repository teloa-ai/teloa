/** Visible fields for a single execution's temporary collaborators. */
export interface TeamMember {
  id: string
  name: string
  status: 'running' | 'inactive' | 'provisioning' | 'failed'
  /** Supplied only when the current view can open a published member detail. */
  detailId?: string
  model?: string
  error?: string
}

export interface TeamTask {
  id: string
  subject: string
  description: string
  status: 'pending' | 'in_progress' | 'completed' | 'deleted'
  ownerName?: string | undefined
  ready: boolean
  blockedBy: string[]
  writeScopes: string[]
  writeScopeWarnings: string[]
}

export interface ExecutionTeamView {
  members: TeamMember[]
  tasks: TeamTask[]
  failure?: string
}
