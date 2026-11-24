import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { ReturnedHandoff, ReturnedReport } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { requireTeam } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'

async function scope(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  record: string,
  employee: string | null,
) {
  await requireTeam(c, owner, team)
  const row = (
    await c.query<{ source_id: string | null; record_type_id: string }>(
      'SELECT source_id,record_type_id FROM business_record_index WHERE team_id=$1 AND id::text=$2',
      [team, record],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'record_not_found')
  await ctx.recordVisibility.require(c, owner, team, employee, row.record_type_id, row.source_id)
}
export async function results(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  record: string,
  employee: string | null,
  before: string | null,
) {
  await scope(ctx, c, owner, team, record, employee)
  const rows = (
    await c.query<ReturnedHandoff>(
      `SELECT h.id,h.source_task AS "sourceTask",h.child_task AS "childTask",t.title,t.state,
    x.version,x.id AS "reportId",x.title AS "reportTitle",x.status FROM work_assignments a JOIN work_handoffs h ON h.source_task=a.task_id JOIN work_tasks t ON t.id=h.child_task
    LEFT JOIN LATERAL(SELECT id,version,title,status FROM work_report_versions rv WHERE rv.task_id=h.child_task ORDER BY version DESC LIMIT 1)x ON true
    WHERE h.workspace_id=$1 AND a.team_id=$2 AND a.record_id=$3 AND ($4::uuid IS NULL OR h.id<$4) ORDER BY h.id DESC LIMIT 51`,
      [owner.workspace.id, team, record, before],
    )
  ).rows
  return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.id : null }
}
export async function resultReport(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  record: string,
  handoff: string,
  version: number,
  employee: string | null,
) {
  await scope(ctx, c, owner, team, record, employee)
  const report = (
    await c.query<ReturnedReport>(
      `SELECT r.id,r.version,r.status,r.title,r.body FROM work_assignments a JOIN work_handoffs h ON h.source_task=a.task_id
    JOIN work_report_versions r ON r.task_id=h.child_task WHERE a.team_id=$1 AND a.record_id=$2 AND h.id::text=$3 AND r.version=$4 AND h.workspace_id=$5`,
      [team, record, handoff, version, owner.workspace.id],
    )
  ).rows[0]
  if (!report) throw new HttpError(404, 'handoff_report_missing')
  const refs = (
    await c.query<{ id: string; recordVersionId: string; digest: string }>(
      `SELECT e.id,e.record_version_id AS "recordVersionId",e.digest FROM work_report_evidence ref JOIN business_evidence e ON e.id=ref.evidence_id
    WHERE ref.report_id=$1 AND e.team_id=$2 AND ref.record_version=e.record_version_id AND ref.digest=e.digest ORDER BY ref.ordinal`,
      [report.id, team],
    )
  ).rows
  const files: ReturnedReport['files'] = []
  for (const ref of refs) {
    try {
      files.push(await ctx.evidence.verifyReference(c, owner, team, null, ref, employee))
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 404)) throw e
    }
  }
  const decisions = (
    await c.query<ReturnedReport['decisions'][number]>(
      'SELECT decision,reason,actor,created_at AS "createdAt" FROM work_report_decisions WHERE report_id=$1 ORDER BY id',
      [report.id],
    )
  ).rows
  const versions = (
    await c.query<{ version: number }>(
      `SELECT v.version FROM work_report_versions r JOIN work_report_versions v ON v.task_id=r.task_id WHERE r.id=$1 ORDER BY v.version DESC`,
      [report.id],
    )
  ).rows.map((r) => r.version)
  return { ...report, versions, files, decisions }
}
