import type { TeamApplicationEntry } from '@teloa/protocol'

export function mcpLink(team: string, app: string, filters?: URLSearchParams) {
  const params = new URLSearchParams(filters ?? { type: 'apps' })
  params.set('mcpTeam', team)
  params.set('mcpApplication', app)
  return '#market?' + params
}
export function applicationInstallationLink(
  team: string,
  app: Pick<TeamApplicationEntry, 'id' | 'transport' | 'mcpTransport'>,
  filters?: URLSearchParams,
) {
  return app.transport === 'mcp' && app.mcpTransport !== 'stdio'
    ? mcpLink(team, app.id, filters)
    : '#employees?' + new URLSearchParams({ team, resource: app.id })
}
