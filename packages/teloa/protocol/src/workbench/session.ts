export interface Workspace {
  id: string
  generalTeamId: string
}

export type DeploymentSession =
  | { status: 'setup-required' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; userId: string; sessionId: string; workspace: Workspace }

export const sessionRoutes = {
  current: '/api/session',
  initialize: '/api/session/initialize',
  login: '/api/session/login',
  logout: '/api/session/logout',
  sessions: '/api/session/devices',
} as const
/** Version reported by the platform serving this deployment. */
export interface DeploymentRelease {
  edition: 'community'
  version: string
  /** Whether this deployment offers the owner's manually submitted product feedback form. */
  manualFeedback: boolean
}
