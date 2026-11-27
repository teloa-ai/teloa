import type { Context } from 'cordis'
import type { ProgramApplicationReference, TeamProgramInspection } from '@teloa/protocol'
import { programManifest, type ProgramScope } from './programs.ts'

/** Match only names requested by the verified file against this team's adopted application versions. */
export async function inspectProgram(
  ctx: Context,
  scope: ProgramScope,
  versionId: string,
  digest: string,
): Promise<TeamProgramInspection> {
  const edition = await programManifest(ctx, scope, versionId, digest)
  const requested = new Map<string, Set<string>>()
  for (const script of edition.manifest?.scripts ?? []) {
    for (const { application, operation } of script.applications) {
      const keys = requested.get(application) ?? new Set<string>()
      keys.add(operation)
      requested.set(application, keys)
    }
  }
  if (!requested.size) return { ...edition, applications: [] }
  type Row = NonNullable<ProgramApplicationReference['installed']> & {
    reference: string
    tools: { key: string; action: 'read' | 'write' }[]
  }
  const { rows } = await ctx.database.pool.query<Row>(
    `SELECT r.source || '/' || r.resource_key AS reference,r.id,v.version,v.definition->>'title' AS title,
       v.definition#>>'{definition,transport}' AS transport,v.definition#>>'{definition,mcpTransport}' AS "mcpTransport",
       v.definition#>'{definition,tools}' AS tools
     FROM team_resources r JOIN visible_teams t ON t.id=r.team_id JOIN team_versions v ON v.id=r.version_id
     WHERE t.workspace_id=$1 AND t.id=$2 AND NOT t.is_example AND r.kind='application'
       AND (r.source || '/' || r.resource_key)=ANY($3::text[])`,
    [scope.workspace, scope.team, [...requested.keys()]],
  )
  const adopted = new Map(
    rows.map(({ reference, tools, ...installed }) => [
      reference,
      { installed, declarations: new Map(tools.map((tool) => [tool.key, tool.action])) },
    ]),
  )
  return {
    ...edition,
    applications: Array.from(requested, ([reference, keys]) => {
      const app = adopted.get(reference)
      return {
        reference,
        installed: app?.installed ?? null,
        operations: Array.from(keys, (key) => ({
          key,
          declaration: app?.declarations.get(key) ?? null,
        })),
      }
    }),
  }
}
