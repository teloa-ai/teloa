import { buffer } from 'node:stream/consumers'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { httpScriptTools, type TeamResource } from '@teloa/protocol'
import {
  skillApplicationProtocolVersion,
  skillHttpApplicationProtocolVersion,
  skillLocalApplicationProtocolVersion,
  skillMcpReceiptProtocolVersion,
  type EmployeeScriptPage,
  type EmployeeScriptQuery,
  type FileRef,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { readProgramManifest } from './programs.ts'

export async function availableProgramScripts(
  ctx: Context,
  client: PoolClient,
  team: string,
  file: FileRef,
  version: number,
) {
  try {
    const stream = await ctx.files.content.verifiedStream(file)
    const manifest = await readProgramManifest(await buffer(stream), file.digest)
    if (!manifest) return new Set<string>()
    const refs = manifest.scripts.flatMap((script) =>
      script.applications.map((item) => item.application),
    )
    const operations = new Map<string, string[]>()
    if (version >= skillApplicationProtocolVersion && refs.length) {
      const { rows } = await client.query<{
        application: string
        definition: Extract<TeamResource, { kind: 'application' }>
      }>(
        `SELECT r.source || '/' || r.resource_key AS application, v.definition
          FROM team_resources r JOIN team_versions v ON v.id=r.version_id
          WHERE r.team_id=$1 AND r.kind='application' AND (r.source || '/' || r.resource_key)=ANY($2::text[])`,
        [team, refs],
      )
      for (const {
        application,
        definition: { definition },
      } of rows) {
        if (definition.mcpTransport === 'streamable-http') {
          operations.set(
            application,
            definition.tools
              .filter(
                (tool) =>
                  tool.action !== 'write' ||
                  !tool.lookup ||
                  version >= skillMcpReceiptProtocolVersion,
              )
              .map((tool) => tool.key),
          )
        } else if (
          version >= skillLocalApplicationProtocolVersion &&
          definition.program &&
          (definition.transport === 'cli' || definition.mcpTransport === 'stdio')
        ) {
          operations.set(
            application,
            definition.tools
              .filter(
                (tool) => tool.action === 'read' && (definition.transport !== 'cli' || tool.cli),
              )
              .map((tool) => tool.key),
          )
        } else if (version >= skillHttpApplicationProtocolVersion) {
          const pair = httpScriptTools(definition)
          if (pair) operations.set(application, [pair.write, pair.lookup])
        }
      }
    }
    return new Set(
      manifest.scripts
        .filter((script) =>
          script.applications.every((item) =>
            operations.get(item.application)?.includes(item.operation),
          ),
        )
        .map((script) => script.id),
    )
  } catch (error) {
    if (
      error instanceof HttpError &&
      ['stored_content_missing', 'stored_digest_mismatch'].includes(error.message)
    )
      return new Set<string>()
    throw error
  }
}

/** A fixed edition may contain both standalone calculations and scripts that need application bindings. */
export async function employeeScriptDirectory(
  ctx: Context,
  client: PoolClient,
  workspace: string,
  team: string,
  employee: string,
  after: EmployeeScriptQuery['after'],
  version: number,
): Promise<EmployeeScriptPage> {
  type Row = EmployeeScriptPage['items'][number] & { artifactId: string; bytes: number }
  const { rows } = await client.query<Row>(
    `SELECT r.id AS "resourceId",v.id AS "versionId",v.version,v.definition->>'title' AS title,
       a.id AS "artifactId",a.digest AS "artifactDigest",a.bytes,g.script,
       jsonb_build_object('installationRevision',p.revision,'employeeRevision',g.revision) AS grants
     FROM team_resources r JOIN visible_teams t ON t.id=r.team_id
     JOIN team_employees e ON e.id=$3 AND e.team_id=t.id AND e.status!='retired' AND e.retirement_request IS NULL
     JOIN team_versions v ON v.id=r.version_id
     JOIN team_resource_artifacts a ON a.resource_id=r.id AND a.version_id=v.id AND a.verified_at IS NOT NULL
       AND a.digest=(v.definition#>>'{definition,program,digest}')
     JOIN LATERAL (SELECT granted,revision FROM team_skill_program_permissions
       WHERE artifact_id=a.id AND workspace_id=$1 ORDER BY revision DESC LIMIT 1) p ON p.granted
     JOIN LATERAL (SELECT DISTINCT ON(script) script,revision,installation_revision,granted
       FROM employee_skill_program_grants WHERE artifact_id=a.id AND employee_id=e.id AND workspace_id=$1
       ORDER BY script,revision DESC) g ON g.granted AND g.installation_revision=p.revision
     WHERE t.workspace_id=$1 AND t.id=$2 AND NOT t.is_example AND r.kind='skill'
       AND ($4::uuid IS NULL OR (r.id,g.script COLLATE "C")>($4::uuid,$5::text COLLATE "C"))
     ORDER BY r.id,g.script COLLATE "C" LIMIT 9`,
    [workspace, team, employee, after?.resourceId ?? null, after?.script ?? null],
  )
  const items: EmployeeScriptPage['items'] = []
  const manifests = new Map<string, Set<string>>()
  const page = rows.slice(0, 8)
  for (const row of page) {
    const { artifactId, bytes, ...item } = row
    let scripts = manifests.get(artifactId)
    if (!scripts) {
      scripts = await availableProgramScripts(
        ctx,
        client,
        team,
        { id: artifactId, digest: item.artifactDigest, bytes },
        version,
      )
      manifests.set(artifactId, scripts)
    }
    if (scripts.has(item.script)) items.push(item)
  }
  const last = page.at(-1)
  return {
    items,
    next:
      rows.length > page.length && last
        ? { resourceId: last.resourceId, script: last.script }
        : null,
  }
}
