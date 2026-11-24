import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { HandoffOptions } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

export async function options(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  team: string,
  task: string,
  query: URLSearchParams,
): Promise<HandoffOptions> {
  const source = await ctx.workDeliveries.task(client, owner, team, task, null)
  const finalReview = query.get('finalReview') === '1'
  const raw = query.get('report'),
    id = query.get('fact') ?? source.factId
  if (raw !== null && !/^[1-9]\d{0,8}$/.test(raw))
    throw new HttpError(400, 'invalid_report_version')
  const detail = raw
    ? await ctx.workDeliveries.detail(client, owner, source, null, Number(raw))
    : null
  if (finalReview && detail && detail.status !== 'accepted')
    throw new HttpError(409, 'final_report_required')
  const fact = id ? await ctx.businessRecords.fact(client, owner, team, id) : null
  if (fact && fact.recordId !== source.recordId) throw new HttpError(404, 'source_fact_not_found')
  const beforeFact = query.get('beforeFact'),
    beforeReport = query.get('beforeReport')
  if ([beforeFact, beforeReport].some((v) => v !== null && !/^[1-9]\d{0,17}$/.test(v)))
    throw new HttpError(400, 'invalid_handoff_cursor')
  const facts = source.recordId
    ? (
        await client.query<{ id: string; version: number; position: string }>(
          `SELECT f.id,v.version,f.position::text FROM business_source_facts f JOIN business_record_versions v ON v.id=f.version_id
    WHERE f.record_id=$1 AND f.team_id=$2 AND ($3::bigint IS NULL OR f.position<$3) ORDER BY f.position DESC LIMIT 51`,
          [source.recordId, team, beforeFact],
        )
      ).rows
    : []
  const reports = (
    await client.query<{ id: string; version: number; title: string }>(
      "SELECT id,version,title FROM work_report_versions WHERE task_id=$1 AND ($2::bigint IS NULL OR version<$2) AND (NOT $3::boolean OR status='accepted') ORDER BY version DESC LIMIT 51",
      [task, beforeReport, finalReview],
    )
  ).rows
  const visibleFacts = facts.slice(0, 50).map(({ id, version }) => ({ id, version }))
  if (fact && !visibleFacts.some((f) => f.id === fact.id))
    visibleFacts.unshift({ id: fact.id, version: fact.version })
  const visibleReports = reports.slice(0, 50)
  if (detail && !visibleReports.some((r) => r.id === detail.id))
    visibleReports.unshift({ id: detail.id, version: detail.version, title: detail.title })
  const labels: Record<string, string> = {}
  if (fact) {
    const result = await client.query<{ fields: { key: string; title: string }[] }>(
      "SELECT definition->'definition'->'fields' AS fields FROM team_versions WHERE id=$1",
      [fact.recordTypeVersionId],
    )
    for (const field of result.rows[0]?.fields ?? []) labels[field.key] = field.title
  }
  const files = new Map<string, HandoffOptions['files'][number]>()
  if (fact) {
    const result = await client.query<HandoffOptions['files'][number]>(
      'SELECT id,record_version_id AS "recordVersionId",title,bytes::int,digest FROM business_evidence WHERE team_id=$1 AND record_version_id=$2 AND complete ORDER BY created_at,id',
      [team, fact.recordVersionId],
    )
    for (const file of result.rows) files.set(file.id, file)
  }
  for (const f of detail?.files ?? [])
    files.set(f.id, {
      id: f.id,
      recordVersionId: f.recordVersionId,
      digest: f.digest,
      title: f.title,
      bytes: f.bytes,
    })
  const recipients = (
    await client.query<HandoffOptions['recipients'][number]>(
      `SELECT e.id,e.name,t.id AS "teamId",t.name AS "teamName" FROM team_employees e JOIN visible_teams t ON t.id=e.team_id
    WHERE t.workspace_id=$1 AND t.id<>$2 AND NOT t.is_example AND t.archived_at IS NULL AND e.status='active' AND e.retirement_request IS NULL AND ($3::text IS NULL OR EXISTS(
      SELECT 1 FROM project_members m JOIN projects p ON p.id=m.project_id WHERE m.employee_id=e.id AND p.id::text=$3 AND p.owner_id=$4 AND p.state NOT IN('archived','completed')))
      ORDER BY t.name,e.name,e.id`,
      [owner.workspace.id, team, query.get('project'), owner.userId],
    )
  ).rows
  return {
    recipients,
    files: [...files.values()],
    fact: fact ? { id: fact.id, version: fact.version, fields: fact.fields, labels } : null,
    facts: visibleFacts,
    nextFacts: facts.length > 50 ? facts[49]!.position : null,
    report: detail
      ? { id: detail.id, version: detail.version, title: detail.title, body: detail.report.body }
      : null,
    reports: visibleReports,
    nextReports: reports.length > 50 ? String(reports[49]!.version) : null,
  }
}
